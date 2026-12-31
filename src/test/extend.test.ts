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
import { extend, ExtensionName } from '../index.js';
import { extensions } from '../extensions/index.js';
import { EVERYTHING, suggested } from './extended.js';

const COMMA = '{\n  "a": 1, // a\n}';
const BARE = '{\n  a: 1 // a\n}';
const accepts = (jsonc: { parse(text: string): unknown }, text: string) => {
	try {
		jsonc.parse(text);
		return true;
	} catch {
		return false;
	}
};

suite('extend', () => {

	test('each extension accepts its own thing, and only that', () => {
		const table = [[], ['trailingComma'], ['unquotedKeys'], ['trailingComma', 'unquotedKeys'], ['unquotedKeys', 'trailingComma', 'unquotedKeys']] as ExtensionName[][];
		assert.deepStrictEqual(table.map(names => [accepts(extend(...names), COMMA), accepts(extend(...names), BARE), accepts(extend(...names), '{ \'a\': 1 }')]), [
			[false, false, false], [true, false, false], [false, true, false], [true, true, false], [true, true, false]
		]);
	});

	test('the functions that edit follow it, and write as the text is written', () => {
		const comma = extend('trailingComma');
		assert.strictEqual(comma.setValue(COMMA, ['b'], 2).text, '{\n  "a": 1, // a\n  "b": 2,\n}');
		assert.strictEqual(comma.insertValue(COMMA, ['b'], 2, { before: 'a' }).text, '{\n  "b": 2,\n  "a": 1, // a\n}');
		assert.strictEqual(comma.renameKey(COMMA, ['a'], 'b').text, '{\n  "b": 1, // a\n}');
		assert.strictEqual(comma.removeValue(COMMA, ['a']).text, '{}');
		const bare = extend('unquotedKeys');
		assert.strictEqual(bare.setValue(BARE, ['b'], 2).text, '{\n  a: 1, // a\n  b: 2\n}');
		// to accept something is not to write it: nobody asked for it
		const text = '{\n  "a": 1\n}';
		assert.strictEqual(extend(...EVERYTHING).setValue(text, ['b'], [2]).text, '{\n  "a": 1,\n  "b": [\n    2\n  ]\n}');
		assert.strictEqual(extend(...EVERYTHING).setValue('{}', ['b'], 2).text, '{\n  "b": 2\n}');
		for (const name of ['setValue', 'insertValue'] as const) {
			assert.throws(() => base[name](COMMA, ['b'], 2), { name: 'SyntaxError', code: 'PropertyNameExpected' });
		}
		assert.throws(() => base.removeValue(BARE, ['a']), { name: 'SyntaxError' });
		assert.throws(() => base.renameKey(BARE, ['a'], 'b'), { name: 'SyntaxError' });
	});

	test('it changes nobody else', () => {
		const before = Object.entries(base);
		const [comma, bare] = [extend('trailingComma'), extend('unquotedKeys')];
		const both = extend('trailingComma', 'unquotedKeys');
		for (let i = 0; i < 2; i++) { // in any order, and more than once
			assert.deepStrictEqual([base, comma, bare, both].map(jsonc => [accepts(jsonc, COMMA), accepts(jsonc, BARE)]), [[false, false], [true, false], [false, true], [true, true]]);
		}
		assert.deepStrictEqual(Object.entries(base), before);
		const names: ExtensionName[] = ['trailingComma'];
		const later = extend(...names);
		names[0] = 'unquotedKeys';
		assert.deepStrictEqual([accepts(later, COMMA), accepts(later, BARE)], [true, false]);
	});

	test('it has the same functions as the package, that can be taken out of it', () => {
		const functions = Object.entries(base).filter(([, value]) => typeof value === 'function' && value !== extend).map(([name]) => name);
		assert.deepStrictEqual(Object.keys(extend()).sort(), functions.sort());
		const { parse, setValue } = extend('trailingComma');
		assert.deepStrictEqual(parse(COMMA), { a: 1 });
		assert.strictEqual(setValue('[1,]', [0], 2).text, '[2,]');
		assert.deepStrictEqual(['[1,]', '{}'].map(parse), [[1], {}]);
	});

	test('a name that does not exist is refused, and the others are said', () => {
		const add = extend as (...names: unknown[]) => unknown;
		for (const name of ['endComma', 'TrailingComma', '', '__proto__', 'constructor', 'toString', '../impl/parser', './trailingComma.js', 'index']) {
			assert.throws(() => add('trailingComma', name), {
				name: 'TypeError', code: 'UnknownExtension', message: `There is no extension ${JSON.stringify(name)}: there are "trailingComma" and "unquotedKeys"`
			});
		}
		for (const [name, type] of [[undefined, 'undefined'], [null, 'object'], [['trailingComma'], 'object'], [5, 'number'], [Symbol('x'), 'symbol'], [Object.create(null), 'object']]) {
			assert.throws(() => add(name), { name: 'TypeError', code: 'UnknownExtension', message: `The name of an extension must be a string, not ${String(type)}` });
		}
	});
});

suite('a text that needs an extension', () => {

	test('is refused, and the error says which one', () => {
		const cases: [string, ExtensionName[], ExtensionName[], string][] = [
			['{ "a": 1, }', [], ['trailingComma'], 'Property name expected at line 1, column 11. To accept it, add the extension "trailingComma"'],
			['[1, 2, /* x */ ]', [], ['trailingComma'], 'Value expected at line 1, column 16. To accept it, add the extension "trailingComma"'],
			['{ a: 1 }', [], ['unquotedKeys'], 'Invalid symbol at line 1, column 3. To accept it, add the extension "unquotedKeys"'],
			['\uFEFF{\n  true: 1 }', [], ['unquotedKeys'], 'Property name expected at line 2, column 3. To accept it, add the extension "unquotedKeys"'],
			['{ a: 1, }', [], ['trailingComma', 'unquotedKeys'], 'Invalid symbol at line 1, column 3. To accept it, add the extensions "trailingComma" and "unquotedKeys"'],
			['{ a: 1, }', ['trailingComma'], ['unquotedKeys'], 'Invalid symbol at line 1, column 3. To accept it, add the extension "unquotedKeys"'],
			['{ a: 1, }', ['unquotedKeys'], ['trailingComma'], 'Property name expected at line 1, column 9. To accept it, add the extension "trailingComma"'],
			// there is something else wrong, after it: this is still the first thing to look at
			['{ "a": [1, ], "b": tru }', [], ['trailingComma'], 'Value expected at line 1, column 12. To accept it, add the extension "trailingComma"'],
			['{ a: 1, "b": tru, }', [], ['unquotedKeys'], 'Invalid symbol at line 1, column 3. To accept it, add the extension "unquotedKeys"'],
		];
		for (const [text, names, needed, message] of cases) {
			assert.throws(() => extend(...names).parse(text), (error: Error) => {
				assert.deepStrictEqual([text, error.name, error.message, suggested(error)], [text, 'SyntaxError', message, needed]);
				return true;
			});
		}
	});

	test('if no extension would do, none is named: and the mistake has the same name with all of them', () => {
		const cases = ['{ "a": tru }', '{ "a": 1 "b": 2 }', '[1, , 2]', '{ "a": 0xff }', '{ \'a\': 1 }', '{ a-b: 1 }', '{ "a": 1,', '{ "a": tru, }', '', '{} {}', '[1, 2', '{ "a" 1 }', '{ "b": foo, a: 1 }'];
		for (const text of cases) {
			const errors = [[], ['trailingComma'], ['unquotedKeys'], EVERYTHING].map(names => {
				try {
					extend(...names as ExtensionName[]).parse(text);
				} catch (error) {
					return String(error);
				}
				throw new Error(`${text} was accepted`);
			});
			assert.deepStrictEqual([text, new Set(errors).size, errors[0].includes('extension')], [text, 1, false], errors.join('\n'));
		}
	});
});

suite('the folder of the extensions', () => {

	// The list is written by hand, and it must be: see src/extensions/index.ts. Here is who keeps an eye on it.
	const files = fs.readdirSync(path.resolve('src/extensions')).filter(name => name !== 'index.ts');

	test('there is a file for each name, and a name for each file', () => {
		assert.deepStrictEqual(files.map(name => name.replace(/\.ts$/, '')).sort(), Object.keys(extensions).sort(), 'a file that is not in the list, or the other way round');
	});

	test('what is in a file has the name of the file', () => {
		for (const file of files) {
			const source = fs.readFileSync(path.resolve('src/extensions', file), 'utf8');
			const exported = [...source.matchAll(/^export const (\w+)/gm)].map(([, name]) => name);
			assert.deepStrictEqual(exported, [file.replace(/\.ts$/, '')], file);
		}
	});

	test('the tests know all of them', () => {
		assert.deepStrictEqual([...EVERYTHING].sort(), Object.keys(extensions).sort());
	});
});
