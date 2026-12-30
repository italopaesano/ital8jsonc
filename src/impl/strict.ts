/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { JsoncSyntaxError } from '../index.js';
import { Node, ParseError, ParseOptions, printParseErrorCode, SyntaxKind } from '../main.js';
import { checkText } from './errors.js';
import { parse, parseTree } from './parser.js';
import { createScanner } from './scanner.js';

const ACCEPTED: ParseOptions = { allowTrailingComma: true, allowUnquotedKeys: true };

/**
 * How many objects and arrays can be one inside the other. The parser calls itself for each level: without a limit, a
 * text made on purpose ends the stack, sooner or later depending on what the program is doing.
 */
export const MAX_DEPTH = 1000;

/** Length of the byte order mark that some Windows editors write at the start of a file. */
export function bomLength(text: string): number {
	return text.charCodeAt(0) === 0xFEFF ? 1 : 0;
}

export function parseStrict(text: string, options?: ParseOptions): any {
	checkText(text);
	const bom = bomLength(text);
	checkDepth(text, bom);
	const errors: ParseError[] = [];
	const accepted = { ...ACCEPTED };
	for (const [name, value] of Object.entries(options || {})) {
		if (value !== undefined) { // `{ allowTrailingComma: undefined }` is as if it was not there
			accepted[name as keyof ParseOptions] = value;
		}
	}
	const value = parse(text.substring(bom), errors, accepted);
	throwFirst(errors, text, bom);
	return value;
}

/** The syntax tree of a text without byte order mark. Every node of it is complete. */
export function parseTreeStrict(text: string): Node {
	checkDepth(text, 0);
	const errors: ParseError[] = [];
	const root = parseTree(text, errors, ACCEPTED);
	throwFirst(errors, text, 0);
	return root!;
}

function throwFirst(errors: ParseError[], text: string, bom: number): void {
	if (errors.length > 0) {
		const code = printParseErrorCode(errors[0].error);
		// 'ValueExpected' -> 'Value expected'
		throw syntaxError(code, code.replace(/(?!^)[A-Z]/g, letter => ' ' + letter.toLowerCase()), text, errors[0].offset + bom, bom);
	}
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

function syntaxError(code: string, message: string, text: string, offset: number, bom: number): JsoncSyntaxError {
	const before = text.substring(bom, offset).split(/\r\n|\r|\n/);
	const line = before.length;
	const column = before[line - 1].length + 1;
	return Object.assign(new SyntaxError(`${message} at line ${line}, column ${column}`), { code, offset, line, column });
}
