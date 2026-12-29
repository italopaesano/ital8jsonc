/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { JSONPath } from '../main.js';

// A second reader of JSON with comments, that shares nothing with the library: it is here to disagree with it.
// It is slow and simple: a regular expression finds the pieces, and JSON.parse decides the rest.

// eslint-disable-next-line no-control-regex
const STRING = /(?<string>"(?:[^"\\\u0000-\u001f]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*")/;

const PIECE = new RegExp([
	/(?<blank>[ \t\r\n]+)/,
	/(?<comment>\/\/[^\r\n]*|\/\*[^]*?\*\/)/,
	STRING,
	/(?<number>-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/,
	/(?<name>[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*)/u,
	/(?<sign>[{}[\]:,])/
].map(part => part.source).join('|'), 'uy');

export interface Piece { kind: string; text: string; start: number; end: number }

/** All the pieces of a text. Throws if something is none of them. */
export function pieces(text: string): Piece[] {
	const all: Piece[] = [];
	for (let start = text.charCodeAt(0) === 0xFEFF ? 1 : 0; start < text.length;) {
		PIECE.lastIndex = start;
		const match = PIECE.exec(text);
		if (!match) {
			throw new SyntaxError(`oracle: ${JSON.stringify(text.substr(start, 10))} at ${start}`);
		}
		const kind = Object.keys(match.groups!).find(name => match.groups![name] !== undefined)!;
		all.push({ kind, text: match[0], start, end: start + match[0].length });
		start += match[0].length;
	}
	return all;
}

/** The value of a text, or a SyntaxError. */
export function read(text: string): any {
	const all = pieces(text).filter(({ kind }) => kind !== 'blank' && kind !== 'comment');
	const json = all.map((piece, i) => {
		const previous = i > 0 ? all[i - 1].text : '';
		const next = i + 1 < all.length ? all[i + 1].text : '';
		if (piece.kind === 'name' && next === ':') {
			return JSON.stringify(piece.text);
		}
		if (piece.text === ',' && (next === '}' || next === ']') && !['', ',', '{', '[', ':'].includes(previous)) {
			return '';
		}
		return piece.text;
	});
	return JSON.parse(json.join(' '));
}

export interface Place {
	path: JSONPath;
	value: any;
	/** Where the key starts, or the value for an element. */
	start: number;
	valueStart: number;
	end: number;
	isArray: boolean;
	isObject: boolean;
	/** How many properties or elements it has. */
	count: number;
}

/** Every value of a good text, with its path and its position. The root is the first. */
export function places(text: string): Place[] {
	const all = pieces(text).filter(({ kind }) => kind !== 'blank' && kind !== 'comment');
	const found: Place[] = [];
	let at = 0;
	const visit = (path: JSONPath, start: number) => {
		const first = all[at++];
		const place: Place = { path, value: undefined, start, valueStart: first.start, end: first.end, isArray: first.text === '[', isObject: first.text === '{', count: 0 };
		found.push(place);
		if (place.isArray || place.isObject) {
			while (all[at].text !== '}' && all[at].text !== ']') {
				const key = all[at];
				if (place.isObject) {
					at += 2; // the key and the colon
				}
				visit([...path, place.isArray ? place.count : key.kind === 'string' ? JSON.parse(key.text) : key.text], key.start);
				place.count++;
				if (all[at].text === ',') {
					at++;
				}
			}
			place.end = all[at++].end;
		}
		place.value = read(text.substring(place.valueStart, place.end));
	};
	visit([], all[0].start);
	return found;
}

/** Whether the text has keys with quotes, and without, among those that can do without. */
export function keyStyles(text: string): { quoted: boolean; bare: boolean } {
	const all = pieces(text).filter(({ kind }) => kind !== 'blank' && kind !== 'comment');
	const keys = all.filter((_, i) => i + 1 < all.length && all[i + 1].text === ':');
	return { quoted: keys.some(({ text: key }) => /^"[A-Za-z_$][\w$]*"$/.test(key)), bare: keys.some(({ kind }) => kind === 'name') };
}
