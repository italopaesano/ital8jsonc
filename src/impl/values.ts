/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { setObjectProperty } from './parser.js';

export type Plain = null | boolean | number | string | Plain[] | PlainObject;
export interface PlainObject { [key: string]: Plain }

export function isObject(value: unknown): value is PlainObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function has(object: object, key: string | number): boolean {
	return Object.prototype.hasOwnProperty.call(object, key);
}

/**
 * A copy of the value made only of what JSON can write.
 *
 * As in JSON.stringify, `toJSON` is used and undefined properties are left out. What JSON.stringify
 * would silently change into something else (NaN, a Map, a function in an array) is an error here.
 */
export function toPlain(value: unknown, parents: unknown[] = []): Plain {
	if (typeof value === 'object' && value !== null && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
		value = (value as { toJSON(): unknown }).toJSON();
	}
	if (value === null || typeof value === 'string' || typeof value === 'boolean') {
		return value;
	}
	if (typeof value === 'number' && isFinite(value)) {
		return value + 0; // -0 is written as 0
	}
	if (parents.includes(value)) {
		throw new TypeError('The value contains itself: it cannot be written as JSON');
	}
	if (Array.isArray(value)) {
		return Array.from(value, item => toPlain(item, [...parents, value]));
	}
	if (typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]') {
		const copy: PlainObject = {};
		for (const [key, item] of Object.entries(value)) {
			if (item !== undefined) {
				setObjectProperty(copy, key, toPlain(item, [...parents, value]));
			}
		}
		return copy;
	}
	const what = typeof value === 'object' ? Object.prototype.toString.call(value).slice(8, -1) : typeof value === 'number' ? String(value) : typeof value;
	throw new TypeError(`JSON cannot write this value: ${what}`);
}

/** The same text for equal values, whatever the order of the keys. */
export function canonical(value: Plain): string {
	if (Array.isArray(value)) {
		return `[${value.map(canonical).join()}]`;
	}
	if (isObject(value)) {
		return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join()}}`;
	}
	return JSON.stringify(value);
}
