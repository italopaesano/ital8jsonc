/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { getNodeValue, JsoncSyntaxError, parse, ParseError, ParseOptions, parseStrict, parseTree, printParseErrorCode } from '../main.js';

/** What parseStrict throws for a broken text. Fails, showing the value, when it returns one. */
function errorOf(text: string, options?: ParseOptions): JsoncSyntaxError {
	let value: unknown;
	try {
		value = parseStrict(text, options);
	} catch (error) {
		assert.ok(error instanceof SyntaxError, `not a SyntaxError: ${error}`);
		return error as JsoncSyntaxError;
	}
	throw new Error(`${JSON.stringify(text)} was accepted, as ${JSON.stringify(value)}`);
}

suite('parseStrict', () => {

	test('accepts comments, trailing commas and keys without quotes', () => {
		const text = '// header\n{\n  "a": 1, // one\n  b: [true, null,], /* two */\n  $c_1: { "d": "e" },\n}\n// footer';
		assert.deepStrictEqual(parseStrict(text), { a: 1, b: [true, null], $c_1: { d: 'e' } });
	});

	test('a misspelled value is an error, not a missing property', () => {
		const text = '{\n  "rule": {\n    "requiresAuth": tru,\n    "roles": [0]\n  }\n}';
		// what happens to who forgets to look at the errors
		assert.deepStrictEqual(parse(text), { rule: { roles: [0] } });

		const error = errorOf(text);
		assert.strictEqual(error.message, 'Value expected at line 3, column 21');
		assert.deepStrictEqual([error.code, error.offset, error.line, error.column], ['ValueExpected', text.indexOf('tru,'), 3, 21]);
	});

	test('broken texts', () => {
		const cases: [string, string, number, number][] = [
			['', 'ValueExpected', 1, 1],
			['  // only a comment', 'ValueExpected', 1, 20],
			['{ "a": 1 "b": 2 }', 'CommaExpected', 1, 10],
			['{ "a" 1 }', 'ColonExpected', 1, 7],
			['{ a b: 1 }', 'ColonExpected', 1, 5],
			['{ "a": }', 'ValueExpected', 1, 8],
			['{ a: b }', 'ValueExpected', 1, 6],
			['[1, foo]', 'ValueExpected', 1, 5],
			['[1, , 2]', 'ValueExpected', 1, 5],
			['{ "a": 1', 'CloseBraceExpected', 1, 9],
			['[1, 2', 'CloseBracketExpected', 1, 6],
			['{} {}', 'EndOfFileExpected', 1, 4],
			['{ a: 1 } foo', 'EndOfFileExpected', 1, 10],
			['foo', 'ValueExpected', 1, 1],
			['{ a-b: 1 }', 'InvalidSymbol', 1, 3],
			['{ 1a: 1 }', 'PropertyNameExpected', 1, 3],
			['{ 1: 1 }', 'PropertyNameExpected', 1, 3],
			['{ "a": \'x\' }', 'InvalidSymbol', 1, 8],
			['{ "a": 0xff }', 'CommaExpected', 1, 9],
			['{ "a": "x }', 'UnexpectedEndOfString', 1, 8],
			['{ "a": 1 /* x }', 'UnexpectedEndOfComment', 1, 10],
			['{ "a": "\\q" }', 'InvalidEscapeCharacter', 1, 8],
			['{ "a": 1. }', 'UnexpectedEndOfNumber', 1, 8],
			['{\r\n  "a": 1\r\n  "b": 2\r\n}', 'CommaExpected', 3, 3],
			['{\r  "a": 1\r  "b": 2\r}', 'CommaExpected', 3, 3],
		];
		for (const [text, code, line, column] of cases) {
			const error = errorOf(text);
			assert.deepStrictEqual([text, error.code, error.line, error.column], [text, code, line, column]);
		}
	});

	test('a byte order mark is not an error, and does not move the position of one', () => {
		assert.deepStrictEqual(parseStrict('\uFEFF{ "a": 1 }'), { a: 1 });
		const error = errorOf('\uFEFF{ "a": }');
		assert.deepStrictEqual([error.offset, error.line, error.column], [8, 1, 8]);
		assert.strictEqual(errorOf('{ "a": 1 }\uFEFF').code, 'InvalidSymbol');
	});

	test('options accept less, never more', () => {
		assert.strictEqual(errorOf('{ "a": 1, }', { allowTrailingComma: false }).code, 'PropertyNameExpected');
		assert.strictEqual(errorOf('{ a: 1 }', { allowUnquotedKeys: false }).code, 'InvalidSymbol');
		assert.strictEqual(errorOf('{ "a": 1 /* x */ }', { disallowComments: true }).code, 'InvalidCommentToken');
		assert.strictEqual(parseStrict('', { allowEmptyContent: true }), undefined);
	});

	test('__proto__ is a key like any other', () => {
		for (const text of ['{ "__proto__": { "admin": true } }', '{ __proto__: { admin: true } }']) {
			const value = parseStrict(text);
			assert.strictEqual(value.admin, undefined);
			assert.deepStrictEqual(Object.keys(value), ['__proto__']);
			assert.strictEqual(Object.getPrototypeOf(value), Object.prototype);
		}
	});

	test('a value that is not an object', () => {
		assert.deepStrictEqual([parseStrict('null'), parseStrict('"x"'), parseStrict('-1.5e3'), parseStrict('[]')], [null, 'x', -1500, []]);
	});
});

suite('parseStrict and JSON.parse', () => {

	// A generator that gives the same texts at every run.
	let seed = 1;
	function random(n: number): number {
		seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
		return (seed >>> 8) % n;
	}
	function pick<T>(items: T[]): T {
		return items[random(items.length)];
	}
	function space(): string {
		return pick(['', '', ' ', '\n', '\r\n', '\t']);
	}
	function value(depth: number): string {
		const list = (item: () => string) => Array.from({ length: random(4) }, () => space() + item() + space()).join(',');
		switch (random(depth > 3 ? 2 : 4)) {
			case 0: return pick(['0', '12', '-1.5', '1e5', '2E-3', '-0', 'true', 'false', 'null']);
			case 1: return pick(['"x"', '""', '"a\\nb"', '"\\u00e9"', '"//no"', '"\\\\"', '"\\""']);
			case 2: return `[${list(() => value(depth + 1))}]`;
			default: return `{${list(() => `${pick(['"a"', '"b"', '"__proto__"'])}${space()}:${space()}${value(depth + 1)}`)}}`;
		}
	}
	function broken(text: string): string {
		const junk = ['{', '}', '[', ']', ',', ':', '"', '\'', '\\', '/', '//', '/*', '0', '1', '.', '-', '+', 'e', 'tru', 'null', 'a', '\n', '\u0001', '\u00a0', '01', '1.', '.5', '\\x'];
		for (let i = random(3); i >= 0; i--) {
			const at = random(text.length + 1);
			text = text.substring(0, at) + pick(['', pick(junk)]) + text.substring(at + random(3));
		}
		return text;
	}
	function outcome(read: (text: string) => unknown, text: string): { value: unknown } | 'error' {
		try {
			return { value: read(text) };
		} catch (error) {
			assert.ok(error instanceof SyntaxError, `${JSON.stringify(text)}: ${error}`);
			return 'error';
		}
	}

	test('accept and refuse the same JSON, and read the same values', () => {
		const json: ParseOptions = { disallowComments: true, allowTrailingComma: false, allowUnquotedKeys: false };
		let accepted = 0;
		const count = 20000;
		for (let i = 0; i < count; i++) {
			const text = broken(value(0));
			const expected = outcome(JSON.parse, text);
			assert.deepStrictEqual({ text, is: outcome(t => parseStrict(t, json), text) }, { text, is: expected });
			accepted += expected === 'error' ? 0 : 1;
		}
		// both kinds of text are there, or the test proves nothing
		assert.ok(accepted > count / 10 && accepted < count * 9 / 10, `accepted ${accepted} of ${count}`);
	});
});

suite('allowUnquotedKeys', () => {

	function read(text: string, options?: ParseOptions) {
		const errors: ParseError[] = [];
		return { value: parse(text, errors, options), errors: errors.map(e => printParseErrorCode(e.error)) };
	}

	test('is off by default', () => {
		assert.deepStrictEqual(read('{ a: 1 }').errors, ['InvalidSymbol', 'PropertyNameExpected', 'ValueExpected']);
		assert.deepStrictEqual(read('{ true: 1 }').errors, ['PropertyNameExpected', 'ValueExpected']);
	});

	test('keys that are identifiers', () => {
		const text = '{ a: 1, _b: 2, $c: 3, d4: 4, perché: 5, true: 6, null: 7, a/* x */: 8 }';
		assert.deepStrictEqual(read(text, { allowUnquotedKeys: true }), {
			value: { a: 8, _b: 2, $c: 3, d4: 4, 'perché': 5, true: 6, null: 7 },
			errors: []
		});
	});

	test('the tree has the exact position of the key', () => {
		const text = '{ first: { second: 1 } }';
		const errors: ParseError[] = [];
		const root = parseTree(text, errors, { allowUnquotedKeys: true })!;
		assert.deepStrictEqual(errors, []);
		const key = root.children![0].children![1].children![0].children![0];
		assert.strictEqual(text.substring(key.offset, key.offset + key.length), 'second');
		assert.strictEqual(JSON.stringify(getNodeValue(root)), '{"first":{"second":1}}');
	});
});
