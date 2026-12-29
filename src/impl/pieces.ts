/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Node, Segment, SyntaxKind } from '../main.js';
import { blanksAtEnd, blanksAtStart, Box, CommaFirst, connect, countBreaks, firstLineEnd, hasComments, lastLineStart, lineIndent, openLine, Slot, Style } from './layout.js';
import { createScanner } from './scanner.js';
import { depth, Plain, print, printKey } from './values.js';

// Adding to an object or array that is in pieces, and removing from it. The rules about comments are already in the
// pieces: what is left to do here is about blanks and commas.

/** Next to which slot something is added. There is none if there is nothing yet. */
export interface Place {
	slot: Slot | undefined;
	side: 'before' | 'after';
}

/** Something to add. */
export interface Item {
	/** Whether it cannot be on one line with the rest. */
	needsLines: boolean;
	/** The value, if it is a new one. */
	plain?: Plain;
	/** Makes the slot. Its `gap`, its commas and their place are up to who adds it. */
	build(style: Style, indent: string, multiline: boolean): Slot;
}

export function newSlot(name: string | undefined, key: string, value: string): Slot {
	return { gap: '', lead: '', leadingComma: '', key, value, beforeComma: '', comma: false, afterComma: '', endsLine: false, name };
}

export function newItem(segment: Segment, plain: Plain): Item {
	return {
		needsLines: false,
		plain,
		build: (style, indent, multiline) => typeof segment === 'string'
			? newSlot(segment, printKey(segment, style), print(plain, style, indent, multiline))
			: newSlot(undefined, '', print(plain, style, indent, multiline))
	};
}

/** An element that is already written somewhere else, with its comments. */
export function movedItem(slot: Slot): Item {
	const moved = { ...slot };
	if (moved.leadingComma) {
		dropLeadingComma(moved);
	}
	return {
		needsLines: moved.endsLine || [moved.lead, moved.value, moved.beforeComma, moved.afterComma].some(text => countBreaks(text) > 0),
		build: () => ({ ...moved, gap: '' })
	};
}

// ---- Commas --------------------------------------------------------------------------------

/**
 * Gives the slot its comma. On several lines it is right after the value, and a comment stays on its line. On one line it
 * is after the comments, or they would become comments of what follows.
 */
function giveComma(slot: Slot, multiline: boolean): void {
	if (!multiline) {
		slot.beforeComma += slot.afterComma;
		slot.afterComma = '';
	} else if (!slot.comma) {
		slot.afterComma = slot.beforeComma + slot.afterComma;
		slot.beforeComma = '';
	}
	slot.comma = true;
}

/** Takes away the comma after the slot, and the blanks before it. */
function dropComma(slot: Slot): void {
	if (slot.comma) {
		slot.comma = false;
		slot.beforeComma = slot.beforeComma.substring(0, blanksAtEnd(slot.beforeComma));
	}
}

/**
 * Takes away the comma that starts the line of a slot. What follows stays in the same column, and the comments between the
 * comma and the slot stay with it.
 */
function dropLeadingComma(slot: Slot): void {
	const rest = slot.leadingComma.substring(1);
	slot.leadingComma = '';
	if (blanksAtStart(rest) < rest.length) {
		slot.lead += withoutEmptyLines(rest.substring(blanksAtStart(rest))); // or they would become comments of nobody
	} else if (countBreaks(rest) === 0 && openLine(slot.lead || slot.gap) !== undefined) {
		if (slot.lead) {
			slot.lead += ' ' + rest;
		} else {
			slot.gap += ' ' + rest;
		}
	}
}

/**
 * Puts a slot on a line that starts with the comma. Its comments, if it has any above, are in the column of the values.
 * @param breaks What goes before: the end of the line above, and perhaps empty lines and comments of nobody.
 */
function giveLeadingComma(slot: Slot, { comma, indent }: CommaFirst, breaks: string, commentIndent: string): void {
	dropComma(slot); // one that comes from another place may have it
	slot.leadingComma = comma;
	const ownLine = openLine(slot.lead);
	if (ownLine !== undefined) {
		slot.gap = breaks + commentIndent;
		slot.lead = slot.lead.substring(0, slot.lead.length - ownLine.length) + indent;
	} else {
		slot.gap = breaks + indent;
		if (countBreaks(slot.lead) === 0) { // comments on the line of the value: they stay next to it
			slot.leadingComma += slot.lead;
			slot.lead = '';
		}
	}
}

/** The comma of the last slot can be on a line of its own, below it. Takes it away, and tells if it was there. */
function takeTailComma(box: Box): boolean {
	if (box.tailComma < 0) {
		return false;
	}
	box.tail = box.tail.substring(0, box.tailComma) + box.tail.substring(box.tailComma + 1);
	box.tailComma = -1;
	return true;
}

// ---- Removing ------------------------------------------------------------------------------

/**
 * Removes a slot, with its comments.
 * @param asModify `modify` has two habits of its own: an object that becomes empty stays on two lines, and the last
 * value never has a comma, even if the text uses it.
 */
export function removeSlot(box: Box, slot: Slot, asModify = false): void {
	const { previous, next } = slot;
	joinLeftovers(next);
	connect(box, previous, next);
	const hadComma = slot.comma || (!next && takeTailComma(box));
	const following = next ? next.gap : box.tail;

	const aboveStart = blanksAtEnd(slot.gap);
	const above = slot.gap.substring(aboveStart);
	const belowEnd = blanksAtStart(following);
	const below = following.substring(0, belowEnd);
	const isClose = aboveStart === 0 && !slot.leftovers; // no comments of nobody before it
	const isFirst = !previous && isClose;
	const isLast = !next && belowEnd === following.length;

	let gap: string;
	if (isFirst && isLast && !hasComments(box)) {
		const lastLine = lastLineStart(below);
		gap = asModify && !box.isArray && lastLine > 0 ? lineBreakBefore(below, lastLine) + below.substring(lastLine) : '';
	} else {
		gap = joinBlanks(box, above, below, isFirst, isLast, isLast && !!previous && isClose && !previous.endsLine);
	}
	// Many slots can go away, one after the other. What is left of them is not put together each time.
	const leftovers = slot.leftovers || [];
	if (aboveStart > 0) {
		leftovers.push(slot.gap.substring(0, aboveStart));
	}
	gap += following.substring(belowEnd);
	if (!next) {
		box.tail = leftovers.join('') + gap;
	} else {
		next.gap = gap;
		if (leftovers.length > 0) {
			next.leftovers = leftovers;
		}
	}

	// Between two slots there is one comma. After the last one there is if there was, and `modify` does not want it.
	if (next && next.leadingComma && (!previous || previous.comma)) {
		dropLeadingComma(next);
	} else if (next && previous) {
		if (previous.comma) {
			// it is already there
		} else if (!next.leadingComma) {
			giveComma(previous, countBreaks(gap) > 0);
		}
	} else if (previous) {
		if (!hadComma || asModify) {
			dropComma(previous);
		} else if (!previous.comma) {
			giveComma(previous, previous.endsLine || countBreaks(gap) > 0);
		}
	}
}

function joinLeftovers(slot: Slot | undefined): void {
	if (slot && slot.leftovers) {
		slot.gap = slot.leftovers.join('') + slot.gap;
		slot.leftovers = undefined;
	}
}

/**
 * What is left between the two neighbours. An empty line on either side stays: it can be what separates the comment of a
 * section from the next key.
 */
function joinBlanks(box: Box, above: string, below: string, isFirst: boolean, isLast: boolean, joinsPrevious: boolean): string {
	const breaksAbove = countBreaks(above);
	const breaksBelow = countBreaks(below);
	// The blanks before the first line break are at the end of a line: those of the line that goes away go with it.
	const linesBelow = below.substring(firstLineEnd(below));
	if (breaksAbove > 0 && breaksBelow > 0) {
		const lines = isFirst || (!isLast && breaksBelow === 1)
			? above.substring(0, lastLineStart(above))
			: above.substring(0, firstLineEnd(above)) + linesBelow.substring(0, lastLineStart(linesBelow));
		return lines + below.substring(lastLineStart(below));
	}
	if (breaksBelow > 0) {
		return linesBelow;
	}
	return joinsPrevious ? below : isLast ? above.substring(0, lastLineStart(above)) + box.indent : above;
}

/** The comments in a text, as close as they can be without going on another line. */
function withoutEmptyLines(text: string): string {
	const scanner = createScanner(text);
	let result = '';
	let blanks = '';
	const flush = () => {
		const line = lastLineStart(blanks);
		result += countBreaks(blanks) > 1 ? lineBreakBefore(blanks, line) + blanks.substring(line) : blanks;
		blanks = '';
	};
	for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
		const piece = text.substring(scanner.getTokenOffset(), scanner.getPosition());
		if (token === SyntaxKind.Trivia || token === SyntaxKind.LineBreakTrivia) {
			blanks += piece;
		} else {
			flush();
			result += piece;
		}
	}
	flush();
	return result;
}

function lineBreakBefore(text: string, lineStart: number): string {
	return text.substring(lineStart - (text.substring(lineStart - 2, lineStart) === '\r\n' ? 2 : 1), lineStart);
}

// ---- Adding --------------------------------------------------------------------------------

export function addSlots(box: Box, place: Place, items: Item[], style: Style): void {
	joinLeftovers(place.slot && (place.side === 'before' ? place.slot : place.slot.next));
	if (!place.slot || !box.first) {
		fill(box, items, style);
	} else if (place.side === 'before') {
		addBefore(box, place.slot, items, style);
	} else {
		addAfter(box, place.slot, items, style);
	}
}

/** Puts new slots in the chain, between two that were one after the other. */
function connectAll(box: Box, previous: Slot | undefined, slots: Slot[], next: Slot | undefined): void {
	for (const slot of slots) {
		connect(box, previous, slot);
		previous = slot;
	}
	connect(box, previous, next);
}

function addBefore(box: Box, slot: Slot, items: Item[], style: Style): void {
	const { previous } = slot;
	const ownIndent = openLine(slot.gap);
	const needsLines = items.some(item => item.needsLines);
	const multiline = ownIndent !== undefined || needsLines;
	const indent = indentOf(box, slot, style);
	const separator = multiline ? style.eol + indent : spaceBetween(box, style);
	const commaFirst = ownIndent !== undefined ? box.commaFirst : undefined;
	const slots = build(box, slot, items, style, indent, multiline);

	slots.forEach((added, i) => {
		added.gap = i > 0 ? separator : slot.gap;
	});
	if (needsLines && ownIndent === undefined) {
		slots[0].gap = slot.gap.substring(0, blanksAtEnd(slot.gap)) + separator;
	}
	slot.gap = separator;
	if (commaFirst && previous && slot.leadingComma) {
		const breaks = slots[0].gap.substring(0, slots[0].gap.length - ownIndent!.length);
		slots.forEach((added, i) => giveLeadingComma(added, commaFirst, i > 0 ? style.eol : breaks, indent));
		slot.gap = style.eol + ownIndent; // it already has its comma
	} else if (commaFirst && !previous && !slot.comma) {
		// the others start with their comma, and now the one that was the first does too
		dropComma(slots[0]);
		slots.slice(1).forEach(added => giveLeadingComma(added, commaFirst, style.eol, indent));
		giveLeadingComma(slot, commaFirst, style.eol, indent);
	} else {
		slots.forEach(added => giveComma(added, multiline));
	}
	connectAll(box, previous, slots, slot);
}

function addAfter(box: Box, slot: Slot, items: Item[], style: Style): void {
	const { next } = slot;
	const hadComma = slot.comma || (!next && takeTailComma(box));
	const following = next ? next.gap : box.tail;
	const breakAfter = countBreaks(following.substring(0, blanksAtStart(following))) > 0;
	const needsLines = items.some(item => item.needsLines);
	const multiline = needsLines || slot.endsLine || (next ? breakAfter : openLine(slot.gap) !== undefined);
	const indent = indentOf(box, slot, style);
	const commaFirst = multiline && !(next && slot.comma) ? box.commaFirst : undefined;
	const separator = multiline ? style.eol + indent : spaceBetween(box, style);
	const slots = build(box, slot, items, style, indent, multiline);
	const last = slots[slots.length - 1];

	for (const added of slots) {
		added.gap = separator;
		dropComma(added);
		if (commaFirst) {
			giveLeadingComma(added, commaFirst, style.eol, indent);
		} else if (added !== last) {
			giveComma(added, multiline);
		}
	}
	if (next ? !next.leadingComma : hadComma) {
		giveComma(last, multiline);
	}
	if (commaFirst) {
		dropComma(slot);
	} else {
		giveComma(slot, multiline);
	}
	if (needsLines && !breakAfter) {
		const rest = style.eol + (next ? indent : box.indent) + following.substring(blanksAtStart(following));
		if (next) {
			next.gap = rest;
		} else {
			box.tail = rest;
		}
	}
	connectAll(box, slot, slots, next);
}

/** Adds to an object or array that has nothing yet, except perhaps comments. */
function fill(box: Box, items: Item[], style: Style): void {
	const isEmpty = !hasComments(box);
	const multiline = box.isRoot || !isEmpty || box.startsLine || countBreaks(box.tail) > 0;
	const indent = multiline ? box.indent + style.unit : box.indent;
	const slots = items.map(item => item.build(style, indent, multiline));
	const padding = box.isArray ? '' : style.padding;
	slots.forEach((added, i) => {
		added.gap = multiline ? style.eol + indent : i > 0 ? spaceBetween(box, style) : padding;
		if (i < slots.length - 1 || (multiline && style.trailingComma)) {
			giveComma(added, multiline);
		}
	});
	if (!multiline) {
		box.tail = padding;
	} else if (isEmpty || countBreaks(box.tail.substring(0, blanksAtStart(box.tail))) === 0) {
		box.tail = style.eol + box.indent + box.tail.substring(blanksAtStart(box.tail));
	} // else, the comments that are already there stay below, away from the new values: they were not about them
	connectAll(box, undefined, slots, undefined);
}

function build(box: Box, near: Slot, items: Item[], style: Style, indent: string, multiline: boolean): Slot[] {
	// A new object, or array, goes on one line if the one next to it does, or the first one there is, and it is not deeper.
	const levels: { object?: number; array?: number } = {};
	const fitsOnLine = ({ plain }: Item) => {
		if (typeof plain !== 'object' || plain === null) {
			return false;
		}
		const type = Array.isArray(plain) ? 'array' : 'object';
		levels[type] = levels[type] ?? levelsOnLine(near.node && near.node.type === type && near.node.children!.length > 0 ? near : box.examples[type]);
		return depth(plain) <= levels[type]!;
	};
	return items.map(item => item.build(style, indent, multiline && !fitsOnLine(item)));
}

/** How many levels there are in a value that is on one line. If it is not, 0. */
function levelsOnLine(slot: Slot | undefined): number {
	const levels = (node: Node): number => (node.children || []).reduce((deepest, child) => Math.max(deepest, levels(child)), 0) + (node.type === 'object' || node.type === 'array' ? 1 : 0);
	return slot && countBreaks(slot.value) === 0 ? levels(slot.node!) : 0;
}

/** The blanks before a slot that starts its line: of this one, or of another one. */
function indentOf(box: Box, near: Slot, style: Style): string {
	for (const slot of [near, ...box.slots.slice(0, 100)]) { // no need to look at thousands of them
		const indent = lineIndent(slot);
		if (indent !== undefined && countBreaks(slot.leadingComma) === 0) {
			// a comma, and the blanks after it, take the place of some blanks
			return slot.leadingComma ? indent + ' '.repeat(1 + blanksAtStart(slot.leadingComma.substring(1))) : indent;
		}
	}
	return box.indent + style.unit;
}

/** What separates two values on the same line. */
function spaceBetween(box: Box, style: Style): string {
	return box.space ?? (style.colon.endsWith(':') ? '' : ' ');
}
