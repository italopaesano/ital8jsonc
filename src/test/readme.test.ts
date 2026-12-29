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
import * as library from '../main.js';

// Runs the examples of the README, and compares what they give with what is written in the comments below them.

suite('README', () => {

	const readme = fs.readFileSync(path.resolve('README.md'), 'utf8').replace(/\r\n/g, '\n');
	const context = vm.createContext({ ...library });

	/** The value of the last expression, or the error, as the README writes it. */
	function run(code: string): string {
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

	test('the functions it names exist', () => {
		for (const [, name] of readme.split('\nAPI\n---')[0].matchAll(/`(\w+)\(/g)) {
			assert.strictEqual(typeof (library as Record<string, unknown>)[name], 'function', name);
		}
	});
});
