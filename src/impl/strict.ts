/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { JsoncSyntaxError, Node, ParseError, ParseOptions, printParseErrorCode } from '../main.js';
import { parse, parseTree } from './parser.js';

const ACCEPTED: ParseOptions = { allowTrailingComma: true, allowUnquotedKeys: true };

/** Length of the byte order mark that some Windows editors write at the start of a file. */
export function bomLength(text: string): number {
	return text.charCodeAt(0) === 0xFEFF ? 1 : 0;
}

export function parseStrict(text: string, options?: ParseOptions): any {
	const bom = bomLength(text);
	const errors: ParseError[] = [];
	const value = parse(text.substring(bom), errors, { ...ACCEPTED, ...options });
	throwFirst(errors, text, bom);
	return value;
}

/** The syntax tree of a text without byte order mark. Every node of it is complete. */
export function parseTreeStrict(text: string): Node {
	const errors: ParseError[] = [];
	const root = parseTree(text, errors, ACCEPTED);
	throwFirst(errors, text, 0);
	return root!;
}

function throwFirst(errors: ParseError[], text: string, bom: number): void {
	if (errors.length === 0) {
		return;
	}
	const code = printParseErrorCode(errors[0].error);
	const offset = errors[0].offset + bom;
	const before = text.substring(bom, offset).split(/\r\n|\r|\n/);
	const line = before.length;
	const column = before[line - 1].length + 1;
	// 'ValueExpected' -> 'Value expected'
	const words = code.replace(/(?!^)[A-Z]/g, letter => ' ' + letter.toLowerCase());
	const error: JsoncSyntaxError = Object.assign(
		new SyntaxError(`${words} at line ${line}, column ${column}`), { code, offset, line, column });
	throw error;
}
