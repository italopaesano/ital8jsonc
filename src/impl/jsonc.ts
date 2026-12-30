/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Jsonc } from '../index.js';
import { editError } from './errors.js';
import { insertValue, removeValue, renameKey, setValue } from './keep-comments.js';
import { readValue, Syntax } from './strict.js';

/** The functions of this library, for texts with a given syntax. */
export function createJsonc(syntax: Syntax): Jsonc {
	return {
		parse(text: string, ...others: unknown[]) {
			checkAlone(others[0]);
			return readValue(text, syntax);
		},
		setValue: (text, path, value, options) => setValue(syntax, text, path, value, options),
		insertValue: (text, path, value, options) => insertValue(syntax, text, path, value, options),
		removeValue: (text, path) => removeValue(syntax, text, path),
		renameKey: (text, path, newKey) => renameKey(syntax, text, path, newKey)
	};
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
		throw editError('InvalidOptions', 'parse takes only the text: it has no options');
	}
}
