/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { suite, test } from 'node:test';
import * as base from '../index.js';
import { JsoncSyntaxError } from '../index.js';
import { getNodeValue, parse as parseTolerantly, ParseError, ParseOptions, parseTree, printParseErrorCode, stripComments } from '../main.js';
import * as extended from './extended.js';
import { Random, rounds } from './random.js';

/** What parse throws for a broken text. Fails, showing the value, when it returns one. */
function errorOf(text: string, parse = base.parse): JsoncSyntaxError {
	let value: unknown;
	try {
		value = parse(text);
	} catch (error) {
		assert.ok(error instanceof SyntaxError, `not a SyntaxError: ${error}`);
		return error as JsoncSyntaxError;
	}
	throw new Error(`${JSON.stringify(text)} was accepted, as ${JSON.stringify(value)}`);
}

suite('parse', () => {

	test('accepts JSON, and comments', () => {
		const text = '// header\n{\n  "a": 1, // one\n  "b": [true, null], /* two */\n  "c": { "d": "e" /* three */ }\n}\n// footer';
		assert.deepStrictEqual(base.parse(text), { a: 1, b: [true, null], c: { d: 'e' } });
	});

	test('and nothing else', () => {
		const cases: [string, string, number][] = [
			['{ "a": 1, }', 'PropertyNameExpected', 11],
			['[1, 2, ]', 'ValueExpected', 8],
			['{ a: 1 }', 'InvalidSymbol', 3],
			['{ true: 1 }', 'PropertyNameExpected', 3],
			['{ \'a\': 1 }', 'InvalidSymbol', 3],
			['{ "a": 1 } # x', 'InvalidSymbol', 12],
			['{ "a": 0xff }', 'InvalidSymbol', 9],
			['{ "a": +1 }', 'InvalidSymbol', 8],
			['{ "a": .5 }', 'InvalidSymbol', 8],
			['{ "a": NaN }', 'InvalidSymbol', 8],
			['{ "a": "x\\\ny" }', 'InvalidEscapeCharacter', 8],
		];
		for (const [text, code, column] of cases) {
			const error = errorOf(text);
			assert.deepStrictEqual([text, error.code, error.column], [text, code, column]);
		}
	});

	test('a misspelled value is an error, not a missing property', () => {
		const text = '{\n  "rule": {\n    "requiresAuth": tru,\n    "roles": [0]\n  }\n}';
		// what happens to who forgets to look at the errors
		assert.deepStrictEqual(parseTolerantly(text), { rule: { roles: [0] } });

		const error = errorOf(text);
		assert.strictEqual(error.message, 'Invalid symbol at line 3, column 21');
		assert.deepStrictEqual([error.code, error.offset, error.line, error.column], ['InvalidSymbol', text.indexOf('tru,'), 3, 21]);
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
			const error = errorOf(text, extended.parse); // the same, and what it accepts is not in the way
			assert.deepStrictEqual([text, error.code, error.line, error.column], [text, code, line, column]);
		}
	});

	test('a byte order mark is not an error, and does not move the position of one', () => {
		assert.deepStrictEqual(base.parse('\uFEFF{ "a": 1 }'), { a: 1 });
		const error = errorOf('\uFEFF{ "a": }');
		assert.deepStrictEqual([error.offset, error.line, error.column], [8, 1, 8]);
		assert.strictEqual(errorOf('{ "a": 1 }\uFEFF').code, 'InvalidSymbol');
	});

	test('it takes only the text, and says so to who comes from another parse', () => {
		const parse = base.parse as (...some: unknown[]) => unknown;
		assert.throws(() => parse('{}', []), { name: 'TypeError', code: 'InvalidOptions', message: /list of errors is in "ital8jsonc\/jsonc-parser"$/ });
		assert.throws(() => parse('{}', { allowTrailingComma: true }), { name: 'TypeError', code: 'InvalidOptions', message: /has no options/ });
		assert.throws(() => parse('{}', (key: string, value: unknown) => value), { name: 'TypeError', code: 'InvalidOptions', message: /no function to change the values/ });
		assert.throws(() => parse('{', []), { code: 'InvalidOptions' }); // before looking at the text
		for (const nothing of [undefined, null]) {
			assert.deepStrictEqual(parse('{}', nothing), {});
		}
		assert.deepStrictEqual(['1', '{}', '[2]'].map(base.parse), [1, {}, [2]]); // the index is not an option
	});

	test('__proto__ is a key like any other', () => {
		for (const value of [base.parse('{ "__proto__": { "admin": true } }'), extended.parse('{ __proto__: { admin: true } }')]) {
			assert.strictEqual(value.admin, undefined);
			assert.deepStrictEqual(Object.keys(value), ['__proto__']);
			assert.strictEqual(Object.getPrototypeOf(value), Object.prototype);
		}
	});

	test('a value that is not an object', () => {
		assert.deepStrictEqual([base.parse('null'), base.parse('"x"'), base.parse('-1.5e3'), base.parse('[]')], [null, 'x', -1500, []]);
	});
});

suite('parse and JSON.parse', () => {

	const source = new Random(1);
	const random = (n: number) => source.below(n);
	const pick = <T>(items: T[]) => source.pick(items);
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
		let accepted = 0;
		const count = rounds(20000);
		for (let i = 0; i < count; i++) {
			const text = broken(value(0));
			const expected = outcome(JSON.parse, text);
			const is = outcome(base.parse, text);
			if (is !== 'error' && expected === 'error' && /\/[/*]/.test(text)) {
				// a comment: without it, there must be nothing else that JSON does not have
				assert.deepStrictEqual({ text, is: outcome(t => JSON.parse(stripComments(t)), text) }, { text, is });
				continue;
			}
			assert.deepStrictEqual({ text, is }, { text, is: expected });
			accepted += expected === 'error' ? 0 : 1;
		}
		// both kinds of text are there, or the test proves nothing
		assert.ok(accepted > count / 10 && accepted < count * 9 / 10, `accepted ${accepted} of ${count}`);
	});
});

suite('JSONTestSuite', () => {

	// Texts that every JSON parser is tried with, collected by somebody else: https://github.com/nst/JSONTestSuite
	const FOLDER = path.resolve('src/test/json-test-suite');
	const files = fs.readdirSync(FOLDER).filter(name => name.endsWith('.json')).map(name => ({ name, text: fs.readFileSync(path.join(FOLDER, name), 'utf8') }));
	const accepts = (parse: (text: string) => unknown, text: string) => {
		try {
			parse(text);
			return true;
		} catch (error) {
			assert.ok(error instanceof SyntaxError, String(error));
			return false;
		}
	};

	test('what is valid is accepted, and what is not is refused, but for the comments', () => {
		const wrong = files.filter(({ name, text }) => /^[yn]/.test(name) && accepts(base.parse, text) !== name.startsWith('y')).map(({ name }) => name);
		assert.deepStrictEqual(wrong, ['n_object_trailing_comment.json', 'n_object_trailing_comment_slash_open.json', 'n_structure_object_with_comment.json']);
		assert.deepStrictEqual([files.length, files.filter(({ name }) => /^[yn]/.test(name)).length], [318, 283]);
	});

	test('where a parser can choose, the choice is the one of JSON.parse, but for the byte order mark', () => {
		const different = files.filter(({ name, text }) => name.startsWith('i') && accepts(base.parse, text) !== accepts(JSON.parse, text)).map(({ name }) => name);
		assert.deepStrictEqual(different, ['i_structure_UTF-8_BOM_empty_object.json']);
	});

	test('the values are the same, and setting them again changes nothing', () => {
		for (const { name, text } of files.filter(({ text: t }) => accepts(JSON.parse, t))) {
			const value = JSON.parse(text);
			assert.deepStrictEqual(base.parse(text), value, name);
			assert.deepStrictEqual(base.setValue(text, [], value), { text, changed: false, droppedComments: [] }, name);
		}
	});
});

suite('allowUnquotedKeys', () => {

	function read(text: string, options?: ParseOptions) {
		const errors: ParseError[] = [];
		return { value: parseTolerantly(text, errors, options), errors: errors.map(e => printParseErrorCode(e.error)) };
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
