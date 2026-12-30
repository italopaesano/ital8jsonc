/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { extensions } from '../extensions/index.js';
import { ExtensionName, JsoncSyntaxError } from '../index.js';
import { Node, ParseError, ParseOptions, printParseErrorCode, SyntaxKind } from '../main.js';
import { checkText, listOf } from './errors.js';
import { parse, parseTree } from './parser.js';
import { createScanner } from './scanner.js';

/** The names of the extensions that a text can use. */
export type Extensions = readonly ExtensionName[];

const EVERY = Object.keys(extensions) as Extensions;

function syntaxOf(names: Extensions): ParseOptions {
	return Object.assign({}, ...names.map(name => extensions[name].syntax));
}

/**
 * How many objects and arrays can be one inside the other. The parser calls itself for each level: without a limit, a
 * text made on purpose ends the stack, sooner or later depending on what the program is doing.
 */
export const MAX_DEPTH = 1000;

/** Length of the byte order mark that some Windows editors write at the start of a file. */
export function bomLength(text: string): number {
	return text.charCodeAt(0) === 0xFEFF ? 1 : 0;
}

/** The value of a text. A broken one has no value, not even in part. */
export function readValue(text: string, names: Extensions): any {
	checkText(text);
	const bom = bomLength(text);
	checkDepth(text, bom);
	const errors: ParseError[] = [];
	const value = parse(text.substring(bom), errors, syntaxOf(names));
	if (errors.length > 0) {
		throw refusal(text, bom, errors[0], names);
	}
	return value;
}

/** The syntax tree of a text that has a value, without its byte order mark. Every node of it is complete. */
export function readTree(text: string, names: Extensions): Node {
	return parseTree(text, [], syntaxOf(names))!;
}

/** The first error of a text. If it is only something that an extension accepts, it says which one. */
function refusal(text: string, bom: number, error: ParseError, names: Extensions): JsoncSyntaxError {
	const firstError = (some: Extensions): ParseError | undefined => {
		const errors: ParseError[] = [];
		parse(text.substring(bom), errors, syntaxOf(some));
		return errors[0];
	};
	const others = EVERY.filter(name => !names.includes(name));
	const last = firstError(EVERY);
	const useful = others.filter(name => {
		if (!last) {
			return firstError(EVERY.filter(other => other !== name)); // all of them are enough: which ones are needed?
		}
		const next = firstError([...names, name]);
		return !next || next.offset > error.offset; // there is an error anyway, but it is another one
	});
	if (useful.length === 0 && last && last.offset === error.offset) {
		error = last; // the same mistake has the same name, whatever the extensions are
	}
	const code = printParseErrorCode(error.error);
	const message = code.replace(/(?!^)[A-Z]/g, letter => ' ' + letter.toLowerCase()); // 'ValueExpected' -> 'Value expected'
	const hint = useful.length === 0 ? '' : `. To accept it, add the extension${useful.length > 1 ? 's' : ''} ${listOf(useful)}`;
	return syntaxError(code, message, text, error.offset + bom, bom, hint);
}

function checkDepth(text: string, bom: number): void {
	let brackets = 0;
	for (let i = 0; i < text.length && brackets <= MAX_DEPTH; i++) {
		brackets += text[i] === '[' || text[i] === '{' ? 1 : 0;
	}
	if (brackets <= MAX_DEPTH) {
		return; // no need to know where they are
	}
	const scanner = createScanner(text);
	let depth = 0;
	for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
		if (token === SyntaxKind.OpenBraceToken || token === SyntaxKind.OpenBracketToken) {
			if (++depth > MAX_DEPTH) {
				throw syntaxError('TooDeep', `More than ${MAX_DEPTH} levels, one inside the other,`, text, scanner.getTokenOffset(), bom);
			}
		} else if (token === SyntaxKind.CloseBraceToken || token === SyntaxKind.CloseBracketToken) {
			depth--;
		}
	}
}

function syntaxError(code: string, message: string, text: string, offset: number, bom: number, hint = ''): JsoncSyntaxError {
	const before = text.substring(bom, offset).split(/\r\n|\r|\n/);
	const line = before.length;
	const column = before[line - 1].length + 1;
	return Object.assign(new SyntaxError(`${message} at line ${line}, column ${column}${hint}`), { code, offset, line, column });
}
