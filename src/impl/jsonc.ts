/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { extensions } from '../extensions/index.js';
import { ExtensionName, Jsonc } from '../index.js';
import { editError, listOf } from './errors.js';
import { insertValue, removeValue, renameKey, setValue } from './keep-comments.js';
import { readValue } from './strict.js';
import { has } from './values.js';

/** The functions of this library, for texts that can use some extensions. They share nothing with those made before. */
export function createJsonc(names: readonly ExtensionName[]): Jsonc {
	names.forEach(checkName);
	return {
		parse(text: string, ...others: unknown[]) {
			checkAlone(others[0]);
			return readValue(text, names);
		},
		setValue: (text, path, value, options) => setValue(names, text, path, value, options),
		insertValue: (text, path, value, options) => insertValue(names, text, path, value, options),
		removeValue: (text, path) => removeValue(names, text, path),
		renameKey: (text, path, newKey) => renameKey(names, text, path, newKey)
	};
}

function checkName(name: unknown): void {
	if (typeof name !== 'string') {
		throw editError('UnknownExtension', `The name of an extension must be a string, not ${typeof name}`);
	}
	if (!has(extensions, name)) {
		throw editError('UnknownExtension', `There is no extension ${JSON.stringify(name)}: there are ${listOf(Object.keys(extensions))}`);
	}
}

/**
 * Other functions with the same name take something else after the text, and to ignore it would be a surprise. A number is
 * fine: it is the index, in `texts.map(parse)`.
 */
function checkAlone(second: unknown): void {
	if (Array.isArray(second)) {
		throw editError('InvalidOptions', 'parse takes only the text, and throws if it is broken. The one that fills a list of errors is in "ital8jsonc/jsonc-parser"');
	}
	if (typeof second === 'function') {
		throw editError('InvalidOptions', 'parse takes only the text: it has no function to change the values, as JSON.parse has');
	}
	if (typeof second === 'object' && second !== null) {
		throw editError('InvalidOptions', 'parse takes only the text: it has no options. To accept more than JSON with comments, there is extend');
	}
}
