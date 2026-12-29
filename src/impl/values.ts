/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { editError } from './errors.js';
import { isIdentifier, setObjectProperty } from './parser.js';
import { MAX_DEPTH } from './strict.js';
import { Style } from './layout.js';

export type Plain = null | boolean | number | string | Plain[] | PlainObject;
export interface PlainObject { [key: string]: Plain }

export function isObject(value: unknown): value is PlainObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function has(object: object, key: string | number): boolean {
	return Object.prototype.hasOwnProperty.call(object, key);
}

function cannotWrite(what: string): Error {
	return editError('InvalidValue', `JSON cannot write this value: ${what}`);
}

/**
 * A copy of the value made only of what JSON can write.
 *
 * As in JSON.stringify, `toJSON` is used and undefined properties are left out. What JSON.stringify
 * would silently change into something else (NaN, a Map, a function in an array) is an error here.
 *
 * An infinite number is let through: a text can have it (`1e999`), and it is fine as long as it stays where it is.
 * Who has to write it finds out in `print`.
 */
export function toPlain(value: unknown, parents: Set<unknown> = new Set()): Plain {
	if (typeof value === 'object' && value !== null && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
		value = (value as { toJSON(): unknown }).toJSON();
	}
	if (value === null || typeof value === 'string' || typeof value === 'boolean') {
		return value;
	}
	if (typeof value === 'number' && !isNaN(value)) {
		return value + 0; // -0 is written as 0
	}
	if (parents.has(value)) {
		throw editError('InvalidValue', 'The value contains itself: it cannot be written as JSON');
	}
	if (parents.size >= MAX_DEPTH && typeof value === 'object') {
		throw editError('InvalidValue', `The value has more than ${MAX_DEPTH} levels, one inside the other`);
	}
	if (Array.isArray(value)) {
		parents.add(value);
		const copy: Plain[] = [];
		for (let i = 0; i < value.length; i++) { // also the holes, that are undefined
			copy.push(toPlain(value[i], parents));
		}
		parents.delete(value);
		return copy;
	}
	if (typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]') {
		parents.add(value);
		const copy: PlainObject = {};
		for (const [key, item] of Object.entries(value)) {
			if (item !== undefined) {
				setObjectProperty(copy, key, toPlain(item, parents));
			}
		}
		parents.delete(value);
		return copy;
	}
	throw cannotWrite(typeof value === 'object' ? Object.prototype.toString.call(value).slice(8, -1) : typeof value === 'number' ? String(value) : typeof value);
}

/**
 * Tells which values are equal, whatever the order of the keys. Each object and array is looked at once, however many
 * times it is asked about: until then, nobody can change it.
 */
export class Comparison {
	private readonly names = new Map<string, string>();
	private readonly known = new Map<object, string>();

	/** The same text for equal values. For an object or an array it is short, whatever there is inside. */
	nameOf(value: Plain): string {
		if (typeof value !== 'object' || value === null) {
			return typeof value === 'number' ? String(value) : JSON.stringify(value); // JSON would say that Infinity is null
		}
		let name = this.known.get(value);
		if (name === undefined) {
			const pieces: string[] = [];
			if (Array.isArray(value)) {
				for (const item of value) {
					pieces.push(this.nameOf(item));
				}
			} else {
				for (const key of Object.keys(value).sort()) {
					pieces.push(JSON.stringify(key) + ':' + this.nameOf(value[key]));
				}
			}
			const content = (Array.isArray(value) ? '[' : '{') + pieces.join();
			name = this.names.get(content);
			if (name === undefined) {
				name = '#' + this.names.size;
				this.names.set(content, name);
			}
			this.known.set(value, name);
		}
		return name;
	}
	areEqual(a: Plain, b: Plain): boolean {
		return this.nameOf(a) === this.nameOf(b);
	}
}

/** How many levels it has: 0 for a scalar. */
export function depth(value: unknown): number {
	if (typeof value !== 'object' || value === null) {
		return 0;
	}
	let deepest = 0;
	for (const item of Array.isArray(value) ? value : Object.values(value)) {
		deepest = Math.max(deepest, depth(item));
	}
	return deepest + 1;
}

export function printKey(key: string, style: Style): string {
	return (style.bareKeys && isIdentifier(key) ? key : JSON.stringify(key)) + style.colon;
}

export function print(value: Plain, style: Style, indent: string, multiline: boolean): string {
	if (typeof value !== 'object' || value === null) {
		if (typeof value === 'number' && !isFinite(value)) {
			throw cannotWrite(String(value));
		}
		return JSON.stringify(value);
	}
	const isArray = Array.isArray(value);
	const [open, close] = isArray ? '[]' : '{}';
	const inner = indent + style.unit;
	const items: string[] = [];
	if (isArray) {
		for (const item of value) {
			items.push(print(item, style, inner, multiline));
		}
	} else {
		for (const key of Object.keys(value)) {
			items.push(printKey(key, style) + print(value[key], style, inner, multiline));
		}
	}
	if (items.length === 0) {
		return open + close;
	}
	if (multiline) {
		const separator = style.eol + inner;
		return open + separator + items.join(',' + separator) + (style.trailingComma ? ',' : '') + style.eol + indent + close;
	}
	const padding = isArray ? '' : style.padding;
	return open + padding + items.join(style.colon.endsWith(':') ? ',' : ', ') + padding + close;
}
