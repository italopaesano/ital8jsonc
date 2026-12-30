/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { suite, test } from 'node:test';
import * as vm from 'node:vm';
import * as library from '../index.js';
import * as jsoncParser from '../main.js';
import { extensions } from '../extensions/index.js';

// Runs the examples of the README, and compares what they give with what is written in the comments below them.

suite('README', () => {

	const readme = fs.readFileSync(path.resolve('README.md'), 'utf8').replace(/\r\n/g, '\n');
	const context = vm.createContext({ ...library });
	const entryPoints: Record<string, Record<string, unknown>> = { 'ital8jsonc': library, 'ital8jsonc/jsonc-parser': jsoncParser };

	/** The value of the last expression, or the error, as the README writes it. */
	function run(code: string): string {
		for (const [, names, from] of code.matchAll(/^import \{ (.*?) \} from '(.*?)';/gm)) {
			for (const [name, alias = name] of names.split(', ').map(item => item.split(' as '))) {
				assert.ok(entryPoints[from] && name in entryPoints[from], `there is no ${name} in ${from}`);
				context[alias] = entryPoints[from][name];
			}
		}
		try {
			// `var` instead of `const`, so that an example can use the names of the ones before it, or change them
			const value = vm.runInContext(code.replace(/^import .*$/gm, '').replace(/^const /gm, 'var '), context);
			return typeof value === 'string' ? value : JSON.stringify(value);
		} catch (error) {
			return `${(error as Error).name}: ${(error as Error).message}`;
		}
	}

	const examples: [string, string][] = [];
	for (const [, block] of readme.matchAll(/^```js\n([^]*?)^```/gm)) {
		if (block.includes('require(')) {
			continue; // how to load the package: `npm run test:package` does it
		}
		let code = '';
		let result = '';
		for (const line of [...block.split('\n'), '']) {
			if (line.startsWith('// ')) {
				result += line.substring(3) + '\n';
			} else {
				if (result) {
					examples.push([code, result.trimEnd()]);
					[code, result] = ['', ''];
				}
				code += line + '\n';
			}
		}
		examples.push([code, result.trimEnd()]);
	}

	test('the examples give what they say', () => {
		let compared = 0;
		for (const [code, expected] of examples.filter(([some]) => some.trim())) {
			const got = run(code);
			if (expected) {
				// after the result there can be an explanation: `{}   <- ...`
				assert.strictEqual(got, expected.replace(/ {2,}<- .*$/, ''), code);
				compared++;
			} else {
				assert.doesNotMatch(got || '', /^\w*Error: /, code);
			}
		}
		assert.ok(compared >= 5, `only ${compared} examples have a result: are they still written in the same way?`);
	});

	test('the example about comments is as its numbers say', () => {
		const [, text] = /```jsonc\n([^]*?)\n```/.exec(readme)!;
		const without = (...where: library.JSONPath) => library.removeValue(text, where).text;
		assert.ok(!/1\. "port"|2\. "port"/.test(without('port')) && /3\. nobody/.test(without('port')) && /4\. the object/.test(without('port')));
		assert.ok(/2\. "a"/.test(without('tags', 1)) && !/1\. "b"/.test(without('tags', 1)));
		assert.ok(!/2\. "a"/.test(without('tags', 0)) && /1\. "b"/.test(without('tags', 0)));
	});

	test('the errors in the table are those that exist', () => {
		const source = fs.readFileSync(path.resolve('src/index.ts'), 'utf8');
		const [, type] = /export type EditErrorCode = ([^;]*);/.exec(source)!;
		const codes = [...type.matchAll(/'(\w+)'/g)].map(([, code]) => code);
		const table = [...readme.matchAll(/^\| `(\w+)` \| `\w*Error` \|/gm)].map(([, code]) => code);
		assert.deepStrictEqual([...table, 'InternalError'], codes);
	});

	test('the extensions in the table are those that exist', () => {
		const table = [...readme.matchAll(/^\| `(\w+)` \| [^`|]*: `/gm)].map(([, name]) => name);
		assert.deepStrictEqual(table, Object.keys(extensions));
	});

	test('the types it shows are those that exist', () => {
		// each interface, without comments and blanks: a field that is missing there would never be found
		const source = fs.readFileSync(path.resolve('src/main.ts'), 'utf8');
		const interfaces = (text: string) => new Map([...text.matchAll(/^export interface (\w+) \{\r?\n([^]*?)^\}/gm)].map(([, name, body]) =>
			[name, body.replace(/\/\*[^]*?\*\//g, '').split('\n').map(line => line.replace(/^\s*(readonly )?|\s+$/g, '').replace(/;$/, '')).filter(line => line).sort()]));
		const real = interfaces(source);
		const shown = interfaces(readme);
		assert.ok(shown.size >= 8, `only ${shown.size}`);
		for (const [name, fields] of shown) {
			assert.deepStrictEqual(fields.map(field => field.split('(')[0]), real.get(name)!.map(field => field.split('(')[0]), name);
		}
	});

	test('the functions it names exist', () => {
		for (const [, name] of readme.split('\nAPI of ')[0].matchAll(/`(\w+)\(/g)) {
			assert.strictEqual(typeof ({ ...jsoncParser, ...library } as Record<string, unknown>)[name], 'function', name);
		}
	});
});
