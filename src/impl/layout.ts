/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Node, SyntaxKind } from '../main.js';
import { isIdentifier } from './parser.js';
import { createScanner } from './scanner.js';

// Who owns which comment, and how the text around is written. Everything here only reads.
//
//   { // about the object                 the line of the bracket: of the object
//     // SECTION                          an empty line below: of nobody
//
//     // about a                          right above a key: of the key
//     "a": 1, // about a, too             after the value, on its line: of the key
//     "b": 2, /* about c */ "c": 3        between two values on one line: the comma decides
//   }

const BLANK = /\s/;
const LINE_BREAK = /\r\n|\r|\n/g;

interface Comment {
	start: number;
	end: number;
	/** `// ...`: whatever is written after it on the same line would become part of it. */
	isLine: boolean;
}

/** A property or an array element, with what belongs to it. */
export interface Slot {
	node: Node;
	/** Where its first comment starts, or the node itself. */
	start: number;
	/** Where the value ends. */
	valueEnd: number;
	/** Where its comma is, or -1. */
	comma: number;
	/** Where the last thing of its own ends: value, comma or comment. */
	end: number;
	endsWithLineComment: boolean;
}

/** An object or an array, seen as the list of its slots. */
export interface Box {
	node: Node;
	/** After the opening bracket, and after the comments on its line. */
	open: number;
	/** The closing bracket. */
	close: number;
	slots: Slot[];
	/** Whether there are comments of the box itself, or of nobody. */
	hasOwnComments: boolean;
}

export function countBreaks(text: string, from: number, to: number): number {
	return (text.substring(from, to).match(LINE_BREAK) || []).length;
}

/** The comments and the comma between two offsets that have no value in between. */
function readGap(text: string, from: number, to: number): { comments: Comment[]; comma: number } {
	const comments: Comment[] = [];
	let comma = -1;
	const scanner = createScanner(text);
	scanner.setPosition(from);
	while (scanner.getPosition() < to) {
		const token = scanner.scan();
		const start = scanner.getTokenOffset();
		if (token === SyntaxKind.CommaToken) {
			comma = start;
		} else if (token === SyntaxKind.LineCommentTrivia || token === SyntaxKind.BlockCommentTrivia) {
			comments.push({ start, end: scanner.getPosition(), isLine: token === SyntaxKind.LineCommentTrivia });
		}
	}
	return { comments, comma };
}

export function readBox(text: string, node: Node): Box {
	const close = node.offset + node.length - 1;
	const children = node.children!;
	const box: Box = { node, open: node.offset + 1, close, slots: [], hasOwnComments: false };

	for (let i = 0; i <= children.length; i++) {
		const previous: Slot | undefined = box.slots[i - 1];
		const next: Node | undefined = children[i];
		const from = previous ? previous.valueEnd : box.open;
		const to = next ? next.offset : close;
		const { comments, comma } = readGap(text, from, to);

		// Before the comma everything is of the value that the comma closes.
		let taken = 0;
		let end = from;
		if (comma >= 0) {
			taken = comments.filter(comment => comment.start < comma).length;
			end = comma + 1;
		}
		// After it, what is on the same line. If the line goes on with the next value, those comments are about that one.
		let last = taken;
		let lineEnd = end;
		while (last < comments.length && countBreaks(text, lineEnd, comments[last].start) === 0) {
			lineEnd = comments[last++].end;
		}
		if (last > taken && !(next && countBreaks(text, lineEnd, next.offset) === 0)) {
			taken = last;
			end = lineEnd;
		}
		if (previous) {
			previous.comma = comma;
			previous.end = end;
			previous.endsWithLineComment = taken > 0 && comments[taken - 1].end === end && comments[taken - 1].isLine;
		} else {
			box.open = end;
			box.hasOwnComments = taken > 0;
		}

		// Going up from the next value: the comments with no empty line in between are its own.
		let first = comments.length;
		if (next) {
			let start = next.offset;
			while (first > taken && countBreaks(text, comments[first - 1].end, start) <= 1) {
				start = comments[--first].start;
			}
			const valueEnd = next.offset + next.length;
			box.slots.push({ node: next, start, valueEnd, comma: -1, end: valueEnd, endsWithLineComment: false });
		}
		box.hasOwnComments = box.hasOwnComments || first > taken;
	}
	return box;
}

/** The comments between two offsets, as they are written. */
export function commentsIn(text: string, from: number, to: number): string[] {
	const comments: string[] = [];
	const scanner = createScanner(text);
	scanner.setPosition(from);
	while (scanner.getPosition() < to) {
		const token = scanner.scan();
		if (token === SyntaxKind.LineCommentTrivia || token === SyntaxKind.BlockCommentTrivia) {
			comments.push(text.substring(scanner.getTokenOffset(), scanner.getPosition()));
		}
	}
	return comments;
}

/** The first offset, from the given one, that is not a blank. */
export function skipBlanks(text: string, offset: number): number {
	while (offset < text.length && BLANK.test(text[offset])) {
		offset++;
	}
	return offset;
}

/** The first offset of the blanks that end at the given one. */
export function skipBlanksBack(text: string, offset: number): number {
	while (offset > 0 && BLANK.test(text[offset - 1])) {
		offset--;
	}
	return offset;
}

function lineStart(text: string, offset: number): number {
	while (offset > 0 && text[offset - 1] !== '\n' && text[offset - 1] !== '\r') {
		offset--;
	}
	return offset;
}

/** The blanks at the start of the line that contains the offset. */
export function indentAt(text: string, offset: number): string {
	return /^[ \t]*/.exec(text.substring(lineStart(text, offset), offset))![0];
}

/** Whether there are only blanks before the offset, on its line. */
export function startsLine(text: string, offset: number): boolean {
	while (offset > 0 && (text[offset - 1] === ' ' || text[offset - 1] === '\t')) {
		offset--;
	}
	return offset === 0 || text[offset - 1] === '\n' || text[offset - 1] === '\r';
}

/** How a text is written, to write new things in the same way. */
export interface Style {
	eol: string;
	/** One level of indentation. */
	unit: string;
	/** Whether the last value of an object or array on several lines has a comma. */
	trailingComma: boolean;
	/** Between a key and its value: `: `, or `:` in compact JSON. */
	colon: string;
	/** Between the brackets and the content of an object on one line: `{ "a": 1 }`. */
	padding: string;
	/** Whether keys that can do without quotes have none. */
	bareKeys: boolean;
}

export function readStyle(text: string, root: Node): Style {
	const eol = /\r\n|\r|\n/.exec(text);
	let unit: string | undefined;
	let trailingComma: boolean | undefined;
	let colon: string | undefined;
	let padding: string | undefined;
	let bareKeys: boolean | undefined;

	// The first example of each thing is enough, and the outermost objects come first.
	const queue: Node[] = [root];
	for (const node of queue) { // the loop also visits what is added on the way
		if (node.type === 'property') {
			const [key, value] = node.children!;
			if (!value) {
				continue; // `modify` also works on broken texts
			}
			const between = text.substring(key.offset + key.length, value.offset);
			if (colon === undefined && /^[ \t]*:[ \t]*$/.test(between)) {
				colon = (between.startsWith(':') ? '' : ' ') + ':' + (between.endsWith(':') ? '' : ' ');
			}
			if (isIdentifier(key.value)) {
				bareKeys = bareKeys ?? text[key.offset] !== '"'; // the others need the quotes: they say nothing
			}
			queue.push(value);
		} else if (node.children && node.children.length > 0) {
			const first = node.children[0];
			const last = node.children[node.children.length - 1];
			if (startsLine(text, first.offset)) {
				const outer = indentAt(text, node.offset);
				const inner = indentAt(text, first.offset);
				if (inner.length > outer.length && inner.startsWith(outer)) {
					unit = unit ?? inner.substring(outer.length);
				}
				trailingComma = trailingComma ?? readGap(text, last.offset + last.length, node.offset + node.length - 1).comma >= 0;
			} else if (node.type === 'object') {
				padding = padding ?? (/^[ \t]/.test(text.substring(node.offset + 1)) ? ' ' : '');
			}
			queue.push(...node.children);
		}
	}
	colon = colon ?? ': ';
	return {
		eol: eol ? eol[0] : '\n',
		unit: unit ?? '  ',
		trailingComma: trailingComma ?? false,
		colon,
		padding: padding ?? (colon.endsWith(':') ? '' : ' '),
		bareKeys: bareKeys ?? false
	};
}
