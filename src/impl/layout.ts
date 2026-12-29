/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Node, SyntaxKind } from '../main.js';
import { isIdentifier } from './parser.js';
import { createScanner } from './scanner.js';

// Who owns which comment, and how the text around is written.
//
//   { // about the object                 the line of the bracket: of the object
//     // SECTION                          an empty line below: of nobody
//
//     // about a                          right above a key: of the key
//     "a": 1, // about a, too             after the value, on its line: of the key
//     "b": 2, /* about c */ "c": 3        between two values on one line: the comma decides
//     // about d
//     , "d": 4                            a comma that starts the line is of the value after it
//   }

// ---- Blanks and lines ----------------------------------------------------------------------
//
// These are loops, and not regular expressions, on purpose: on a long run of blanks, an expression that ends with `$`
// starts again from each of them.

const isBreak = (char: string) => char === '\n' || char === '\r';
const isSpace = (char: string) => char === ' ' || char === '\t';

export function countBreaks(text: string, from = 0, to = text.length): number {
	let count = 0;
	for (let i = from; i < to; i++) {
		if (text[i] === '\n' || (text[i] === '\r' && !(i + 1 < to && text[i + 1] === '\n'))) {
			count++;
		}
	}
	return count;
}

/** How many of the first characters are blank. */
export function blanksAtStart(text: string): number {
	let i = 0;
	while (i < text.length && (isSpace(text[i]) || isBreak(text[i]))) {
		i++;
	}
	return i;
}

/** Where the blanks at the end start. */
export function blanksAtEnd(text: string): number {
	let i = text.length;
	while (i > 0 && (isSpace(text[i - 1]) || isBreak(text[i - 1]))) {
		i--;
	}
	return i;
}

/** Where the last line of some blanks starts: 0 if there is only one. */
export function lastLineStart(text: string): number {
	let offset = text.length;
	while (offset > 0 && !isBreak(text[offset - 1])) {
		offset--;
	}
	return offset;
}

/** Where each line starts. A comment on several lines is all on the line where it starts: inside of it there are no others. */
function lineStarts(text: string): number[] {
	const starts = [0];
	const scanner = createScanner(text);
	for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
		if (token === SyntaxKind.LineBreakTrivia) {
			starts.push(scanner.getPosition());
		}
	}
	return starts;
}

/** Where the last line starts, as above: 0 if there is only one. */
export function lastLineOutsideComments(text: string): number {
	return countBreaks(text) === 0 ? 0 : lineStarts(text).pop()!;
}

/** The lines of a text. There can be thousands of values on the same one: where it starts is looked for only once. */
export class Lines {
	private readonly starts: number[];

	constructor(private readonly text: string) {
		this.starts = lineStarts(text);
	}
	/** The blanks at the start of the line that contains the offset. A comma that starts the line counts as a blank. */
	indentAt(offset: number): string {
		let low = 0;
		let high = this.starts.length;
		while (high - low > 1) {
			const middle = (low + high) >> 1;
			if (this.starts[middle] <= offset) {
				low = middle;
			} else {
				high = middle;
			}
		}
		let indent = '';
		let i = this.starts[low];
		const readBlanks = () => {
			while (i < offset && isSpace(this.text[i])) {
				indent += this.text[i++];
			}
		};
		readBlanks();
		if (i < offset && this.text[i] === ',') {
			indent += ' ';
			i++;
			readBlanks();
		}
		return indent;
	}
}

/** Where the first line ends, before its line break. */
export function firstLineEnd(text: string): number {
	let i = 0;
	while (i < text.length && !isBreak(text[i])) {
		i++;
	}
	return i;
}

/** Whether there are only blanks before the offset, on its line, or blanks and a comma. */
export function startsLine(text: string, offset: number): boolean {
	const skipSpaces = () => {
		while (offset > 0 && isSpace(text[offset - 1])) {
			offset--;
		}
	};
	skipSpaces();
	if (offset > 0 && text[offset - 1] === ',') {
		offset--;
		skipSpaces();
	}
	return offset === 0 || isBreak(text[offset - 1]);
}

/** If the text ends with the blanks of a new line, those blanks. */
export function openLine(text: string): string | undefined {
	const start = lastLineStart(text);
	return start > 0 && blanksAtStart(text.substring(start)) === text.length - start ? text.substring(start) : undefined;
}

// ---- An object or an array, in pieces ------------------------------------------------------

/**
 * A property or an array element, with what belongs to it. Its pieces, one after the other, are its text:
 * `gap` `lead` `leadingComma` `key` `value` `beforeComma` `,` `afterComma`
 */
export interface Slot {
	/** Between what comes before and this one: blanks, and comments of nobody. */
	gap: string;
	/** The comments right above it, or before it on its line, with the blanks that follow. */
	lead: string;
	/** The comma that separates it from the one before, when it is on a line after that: `, `. */
	leadingComma: string;
	/** From the start of the key to the value. Empty for an array element. */
	key: string;
	value: string;
	/** The comments on the line of the value, before the comma, or if there is no comma. */
	beforeComma: string;
	comma: boolean;
	/** The comments on the line of the value, after the comma. */
	afterComma: string;
	/** Its last comment is a `// ...`: whatever is written on the same line would become part of it. */
	endsLine: boolean;

	previous?: Slot;
	next?: Slot;
	/** What goes before the gap: comments of nobody, that were around the slots that are gone. */
	leftovers?: string[];

	/** The name of the key. */
	name?: string;
	/** The value in the tree, if the slot comes from the text. */
	node?: Node;
}

export interface Box {
	isArray: boolean;
	/** The comments on the line of the opening bracket. */
	open: string;
	/** The slots of the text, that never change: to add and to remove, there is the chain that starts from `first`. */
	slots: readonly Slot[];
	first?: Slot;
	/** Between the last slot and the closing bracket: blanks, and comments of nobody. */
	tail: string;
	/** Where, in the tail, is the comma of the last slot, when it is on a line after that. Otherwise -1. */
	tailComma: number;

	/** The blanks at the start of the line of the opening bracket. */
	indent: string;
	isRoot: boolean;
	/** Whether the value, or its key, is the first thing on its line. */
	startsLine: boolean;

	// How it is written, from its first example. It is read at the start: what is an example now may go away later.

	/** How the lines start, when a comma starts them. */
	commaFirst?: CommaFirst;
	/** What separates two values on the same line. */
	space?: string;
	/** An object that is not empty, and an array. */
	examples: { object?: Slot; array?: Slot };
}

export interface CommaFirst {
	comma: string;
	/** The blanks before the comma. */
	indent: string;
}

interface Comment {
	start: number;
	end: number;
	isLine: boolean;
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

export function readBox(text: string, node: Node, lines: Lines): Box {
	const item = node.parent && node.parent.type === 'property' ? node.parent : node;
	const slots: Slot[] = [];
	const box: Box = {
		isArray: node.type === 'array', open: '', slots, tail: '', tailComma: -1,
		indent: lines.indentAt(node.offset), isRoot: !node.parent, startsLine: startsLine(text, item.offset), examples: {}
	};
	const close = node.offset + node.length - 1;
	const children = node.children!;

	let from = node.offset + 1;
	for (let i = 0; i <= children.length; i++) {
		const previous: Slot | undefined = slots[i - 1];
		const next: Node | undefined = children[i];
		const to = next ? next.offset : close;
		const { comments, comma } = readGap(text, from, to);

		// What is on the line of the value before, or of the bracket.
		let taken = 0;
		let end = from;
		const takeLine = (limit: number) => {
			while (taken < comments.length && comments[taken].start < limit && countBreaks(text, end, comments[taken].start) === 0) {
				end = comments[taken++].end;
			}
		};
		takeLine(comma >= 0 ? comma : to);
		const isTrailing = !!previous && comma >= 0 && countBreaks(text, end, comma) === 0;
		if (isTrailing) {
			previous.beforeComma = text.substring(from, comma);
			previous.comma = true;
			from = comma + 1;
			end = from;
		}
		const before = isTrailing ? taken : 0;
		if (isTrailing) {
			takeLine(to);
		}
		if (taken > before && next && comma < end && countBreaks(text, end, next.offset) === 0) {
			// the line goes on with the next value: those comments are about that one
			taken = before;
			end = from;
		}
		const line = text.substring(from, end);
		if (previous) {
			previous[isTrailing ? 'afterComma' : 'beforeComma'] = line;
			previous.endsLine = taken > before && comments[taken - 1].isLine;
		} else {
			box.open = line;
		}

		if (!next) {
			box.tail = text.substring(end, close);
			box.tailComma = comma >= end ? comma - end : -1;
			break;
		}

		// Going up from the next value, or from its comma: the comments with no empty line in between are its own.
		const anchor = previous && comma >= end ? comma : next.offset;
		let start = anchor;
		let last = comments.length;
		while (last > taken && comments[last - 1].start > anchor) {
			last--;
		}
		while (last > taken && countBreaks(text, comments[last - 1].end, start) <= 1) {
			start = comments[--last].start;
		}
		const value = next.type === 'property' ? next.children![1] : next;
		const valueStart = value ? value.offset : next.offset + next.length;
		const slot: Slot = {
			gap: text.substring(end, start),
			lead: text.substring(start, anchor),
			leadingComma: text.substring(anchor, next.offset),
			key: text.substring(next.offset, valueStart),
			value: text.substring(valueStart, next.offset + next.length),
			beforeComma: '', comma: false, afterComma: '', endsLine: false,
			name: next.type === 'property' ? next.children![0].value : undefined,
			node: value
		};
		slots.push(slot);
		connect(box, previous, slot);
		from = next.offset + next.length;

		if (slot.leadingComma) {
			if (!box.commaFirst) {
				const blanks = slot.leadingComma.substring(1);
				const isPlain = blanksAtStart(blanks) === blanks.length && countBreaks(blanks) === 0;
				box.commaFirst = { comma: ',' + (isPlain ? blanks : ' '), indent: lineIndent(slot)! };
			}
		} else if (previous && box.space === undefined && blanksAtStart(slot.gap) === slot.gap.length && countBreaks(slot.gap) === 0) {
			box.space = slot.gap;
		}
		if (value && (value.type === 'object' || value.type === 'array') && value.children!.length > 0) {
			box.examples[value.type] = box.examples[value.type] || slot;
		}
	}
	return box;
}

/** Puts one slot after the other in the chain. Without the first one, the other is where the chain starts. */
export function connect(box: Box, previous: Slot | undefined, next: Slot | undefined): void {
	if (previous) {
		previous.next = next;
	} else {
		box.first = next;
	}
	if (next) {
		next.previous = previous;
	}
}

/** The blanks before a slot, or before its comments, if they start a line. */
export function lineIndent(slot: Slot): string | undefined {
	const before = slot.gap + slot.lead;
	const start = lastLineOutsideComments(before);
	return start > 0 ? before.substring(start, start + blanksAtStart(before.substring(start))) : undefined;
}

export function writeBox(box: Box): string {
	const pieces = [box.isArray ? '[' : '{', box.open];
	for (let slot = box.first; slot; slot = slot.next) {
		pieces.push((slot.leftovers || []).join(''), slot.gap, slot.lead, slot.leadingComma, slot.key, slot.value, slot.beforeComma, slot.comma ? ',' : '', slot.afterComma);
	}
	pieces.push(box.tail, box.isArray ? ']' : '}');
	return pieces.join('');
}

/** Whether there are comments in an object that has nothing else. */
export function hasComments(box: Box): boolean {
	return blanksAtStart(box.open) < box.open.length || blanksAtStart(box.tail) < box.tail.length;
}

/** The comments in a text, as they are written. */
export function commentsIn(text: string): string[] {
	const comments: string[] = [];
	const scanner = createScanner(text);
	for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
		if (token === SyntaxKind.LineCommentTrivia || token === SyntaxKind.BlockCommentTrivia) {
			comments.push(text.substring(scanner.getTokenOffset(), scanner.getPosition()));
		}
	}
	return comments;
}

// ---- Style ---------------------------------------------------------------------------------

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

export function readStyle(text: string, root: Node, lines: Lines): Style {
	const eol = /\r\n|\r|\n/.exec(text);
	let unit: string | undefined;
	let trailingComma: boolean | undefined;
	let colon: string | undefined;
	let padding: string | undefined;
	let bareKeys: boolean | undefined;

	// The first example of each thing is enough, and the outermost objects come first.
	const queue: Node[] = [root];
	for (const node of queue) { // the loop also visits what is added on the way
		if (unit !== undefined && trailingComma !== undefined && colon !== undefined && padding !== undefined && bareKeys !== undefined) {
			break;
		}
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
				const outer = lines.indentAt(node.offset);
				const inner = lines.indentAt(first.offset);
				if (inner.length > outer.length && inner.startsWith(outer)) {
					unit = unit ?? inner.substring(outer.length);
				}
				trailingComma = trailingComma ?? readGap(text, last.offset + last.length, node.offset + node.length - 1).comma >= 0;
			} else if (node.type === 'object') {
				padding = padding ?? (isSpace(text[node.offset + 1]) ? ' ' : '');
			}
			for (const child of node.children) {
				queue.push(child);
			}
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
