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

/**
 * What each comment is about, by the rules of the README: the path of a value, with `{ free: true }` at the end for the
 * comments of an object or array itself, or of nobody. It counts lines, where the library looks for line breaks.
 * If a comment is written twice, both are there: the list has the comments in the order of the text.
 */
export function owners(text: string): { comment: string; path: unknown[] }[] {
	const all = pieces(text).filter(({ kind }) => kind !== 'blank');
	const lineStarts = [0];
	for (const { index } of text.matchAll(/\r\n|\r|\n/g)) {
		lineStarts.push(index! + (text.startsWith('\r\n', index) ? 2 : 1));
	}
	const lineOf = (offset: number) => {
		let [low, high] = [0, lineStarts.length];
		while (high - low > 1) {
			const middle = (low + high) >> 1;
			[low, high] = lineStarts[middle] <= offset ? [middle, high] : [low, middle];
		}
		return low;
	};
	const firstLine = (piece: Piece) => lineOf(piece.start);
	const lastLine = (piece: Piece) => lineOf(piece.end);

	const found: { start: number; comment: string; path: unknown[] }[] = [];
	const give = (some: Piece[], path: unknown[]) => some.forEach(({ start, text: comment }) => found.push({ start, comment, path }));
	let at = 0;
	const comments = () => {
		const some: Piece[] = [];
		while (at < all.length && all[at].kind === 'comment') {
			some.push(all[at++]);
		}
		return some;
	};
	/** Takes from the start those that go on with a line, and tells where that line has arrived. */
	const onLine = (some: Piece[], line: number): number => {
		while (some.length > 0 && firstLine(some[0]) === line) {
			line = lastLine(some.shift()!);
		}
		return line;
	};

	const visit = (path: unknown[]): Piece => {
		const open = all[at++];
		if (open.text !== '{' && open.text !== '[') {
			return open;
		}
		const free = [...path, { free: true }];
		let before: Piece = open;
		let owner: unknown[] = free; // of what is on the line of `before`
		for (let index = 0; ; index++) {
			const above = comments();
			const comma = all[at].text === ',' ? all[at++] : undefined;
			const below = comma ? comments() : [];
			const next = all[at];
			const isEnd = next.text === '}' || next.text === ']';
			const nextPath = isEnd ? free : [...path, open.text === '[' ? index : next.kind === 'string' ? JSON.parse(next.text) : next.text];

			// Rule 2 (and 4 for the bracket): what is on the same line.
			const rest = [...above];
			let line = onLine(rest, lastLine(before));
			const beside = above.slice(0, above.length - rest.length);
			let lines: Piece[]; // the comments on lines of their own
			let close: Piece;   // what they must be close to, to be about the next value
			if (comma && rest.length === 0 && firstLine(comma) === line) {
				give(beside, owner);
				const others = [...below];
				line = onLine(others, line);
				const besideComma = below.slice(0, below.length - others.length);
				give(besideComma, !isEnd && firstLine(next) === line ? nextPath : owner); // the line goes on: the comma decides
				[lines, close] = [others, next];
			} else if (comma) {
				give(beside, owner);
				give(below, isEnd ? free : nextPath); // this comma starts the line of the next value
				[lines, close] = [rest, isEnd ? next : comma];
			} else {
				give(beside, !isEnd && firstLine(next) === line ? nextPath : owner);
				[lines, close] = [rest, next];
			}
			// Rules 1 and 3: going up from the next value, until there is an empty line.
			while (lines.length > 0 && !isEnd && firstLine(close) - lastLine(lines[lines.length - 1]) <= 1) {
				close = lines.pop()!;
				give([close], nextPath);
			}
			give(lines, free);

			if (isEnd) {
				return all[at++];
			}
			if (open.text === '{') {
				at++;
				give(comments(), nextPath);
				at++; // the colon
				give(comments(), nextPath);
			}
			before = visit(nextPath);
			owner = nextPath;
		}
	};
	give(comments(), ['before']);
	visit([]);
	give(comments(), ['after']);
	return found.sort((a, b) => a.start - b.start).map(({ comment, path }) => ({ comment, path }));
}
