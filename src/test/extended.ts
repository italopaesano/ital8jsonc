/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { extend, ExtensionName, Jsonc, JsoncSyntaxError } from '../index.js';

/** All that a text can have, besides JSON with comments. */
export const EVERYTHING: ExtensionName[] = ['trailingComma', 'unquotedKeys'];

/** The functions with all the extensions. */
export const all = extend(...EVERYTHING);

/** Any number of extensions, from none to all but one. */
export const others: { names: ExtensionName[]; jsonc: Jsonc }[] = Array.from({ length: 2 ** EVERYTHING.length - 1 }, (_, mask) => {
	const names = EVERYTHING.filter((__, i) => mask & 1 << i);
	return { names, jsonc: extend(...names) };
});

/** How many times the others gave the same answer as all of them, and how many they refused the text. */
export const count = { same: 0, refused: 0 };

/** The extensions that an error says to add. */
export function suggested(error: unknown): ExtensionName[] {
	const [, list = ''] = /\. To accept it, add the extensions? (.*)$/.exec((error as Error).message) || [];
	return [...list.matchAll(/"(\w+)"/g)].map(([, name]) => name as ExtensionName);
}

type Outcome = { value: unknown } | { error: JsoncSyntaxError };

function outcome(run: () => unknown): Outcome {
	try {
		return { value: run() };
	} catch (error) {
		return { error: error as JsoncSyntaxError };
	}
}
const told = (result: Outcome) => 'error' in result
	? { name: result.error.name, message: result.error.message, code: result.error.code, offset: result.error.offset }
	: result;

/**
 * A function with all the extensions, that at each call is compared with the same one that has fewer. An extension decides
 * what is accepted, and nothing else: whoever accepts a text gives the same answer, comments and layout included. Whoever
 * does not says which extensions are missing, and they are enough.
 */
function everywhere<Name extends keyof Jsonc>(name: Name): Jsonc[Name] {
	return ((...args: [string, ...unknown[]]) => {
		const run = (jsonc: Jsonc) => outcome(() => (jsonc[name] as (...some: unknown[]) => unknown)(...args));
		const expected = run(all);
		for (const { names, jsonc } of others) {
			const result = run(jsonc);
			const missing = 'error' in result ? suggested(result.error) : [];
			if (missing.length > 0) {
				count.refused++;
				assert.ok(missing.every(extension => !names.includes(extension)));
				if (!('error' in outcome(() => all.parse(args[0])))) {
					extend(...names, ...missing).parse(args[0]); // or it throws
				}
			} else {
				count.same++;
				assert.deepStrictEqual(told(result), told(expected), `${name} with ${JSON.stringify(names)}: ${typeof args[0] === 'string' ? args[0] : typeof args[0]}`);
			}
		}
		if ('error' in expected) {
			throw expected.error;
		}
		return expected.value;
	}) as Jsonc[Name];
}

/** Fails if there was little to compare: then the tests before it would prove nothing about the extensions. */
export function checkCount(least: number): void {
	assert.ok(count.same >= least && count.refused >= least, `the same: ${count.same}, refused: ${count.refused}`);
}

export const parse = everywhere('parse');
export const setValue = everywhere('setValue');
export const insertValue = everywhere('insertValue');
export const removeValue = everywhere('removeValue');
export const renameKey = everywhere('renameKey');
