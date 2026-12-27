/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { DroppedComment, EditedText, InsertionOptions, JSONPath, Node, Segment } from '../main.js';
import { Box, commentsIn, countBreaks, indentAt, readBox, readStyle, skipBlanks, skipBlanksBack, Slot, startsLine, Style } from './layout.js';
import { isIdentifier, setObjectProperty } from './parser.js';
import { bomLength, parseStrict, parseTreeStrict } from './strict.js';
import { canonical, has, isObject, Plain, PlainObject, toPlain } from './values.js';

// The functions that change a text and keep its comments.
//
// The way to keep a comment is not to write its surroundings again: only what changes is replaced, down to the
// single value. Each step reads the text again, so that no offset can be out of date.

// ---- The four operations -------------------------------------------------------------------

export function setValue(text: string, path: JSONPath, value: unknown, options: InsertionOptions = {}): EditedText {
	checkPath(path, true);
	const plain = toPlain(value);
	return edited(text, (body, dropped) => {
		const root = parseTreeStrict(body);
		let node = root;
		for (let i = 0; i < path.length; i++) {
			const item = childAt(node, path[i]);
			if (!item) {
				const place = placeOf(body, node, path.slice(0, i + 1), options);
				return add(body, path.slice(0, i), place, [write(path[i], nest(path, i + 1, plain))]);
			}
			node = valueNode(item);
		}
		return replace(body, path, valueAt(parseStrict(body), path), plain, dropped);
	}, before => {
		if (path.length === 0) {
			return plain;
		}
		let i = 0;
		let holder = before;
		while (i < path.length - 1 && has(holder as PlainObject, path[i])) {
			holder = child(holder, path[i++]);
		}
		assign(holder, path[i], nest(path, i + 1, plain));
		return before;
	});
}

export function insertValue(text: string, path: JSONPath, value: unknown, options: InsertionOptions = {}): EditedText {
	const atEnd = Array.isArray(path) && lastOf(path) === -1;
	checkPath(atEnd ? [...path.slice(0, -1), 0] : path);
	const plain = toPlain(value);
	const holderPath = path.slice(0, -1);
	const last = lastOf(path);
	return edited(text, body => {
		const holder = nodeAt(parseTreeStrict(body), holderPath);
		if (!holder) {
			throw new Error(`${show(holderPath)} does not exist: nothing can be inserted in it`);
		}
		if (typeof last === 'string' && childAt(holder, last)) {
			throw new Error(`${show(path)} already exists`);
		}
		return add(body, holderPath, placeOf(body, holder, path, options), [write(last, plain)]);
	}, before => {
		const holder = valueAt(before, holderPath);
		if (Array.isArray(holder)) {
			holder.splice(atEnd ? holder.length : last as number, 0, plain);
		} else {
			assign(holder, last, plain);
		}
		return before;
	});
}

export function removeValue(text: string, path: JSONPath): EditedText {
	checkPath(path);
	return edited(text, body => nodeAt(parseTreeStrict(body), path) ? remove(body, path) : body, before => {
		const holder = valueAt(before, path.slice(0, -1));
		if (Array.isArray(holder)) {
			holder.splice(lastOf(path) as number, 1);
		} else {
			delete (holder as PlainObject)[lastOf(path)];
		}
		return before;
	});
}

export function renameKey(text: string, path: JSONPath, newKey: string): EditedText {
	checkPath(path);
	const oldKey = lastOf(path);
	if (typeof oldKey !== 'string' || typeof newKey !== 'string') {
		throw new TypeError('Only a key can be renamed, and its new name must be a string');
	}
	const holderPath = path.slice(0, -1);
	return edited(text, body => {
		const root = parseTreeStrict(body);
		const holder = nodeAt(root, holderPath);
		const property = holder && childAt(holder, oldKey);
		if (!holder || !property || newKey === oldKey) {
			return body;
		}
		if (childAt(holder, newKey)) {
			throw new Error(`${show([...holderPath, newKey])} already exists: with two keys of the same name, one of the values would be lost`);
		}
		const key = property.children![0];
		// The quotes stay as they are, unless the old name had them only because it could not do without.
		const wasBare = body[key.offset] !== '"' || (!isIdentifier(oldKey) && readStyle(body, root).bareKeys);
		const bare = wasBare && isIdentifier(newKey);
		return splice(body, key.offset, key.offset + key.length, bare ? newKey : JSON.stringify(newKey));
	}, before => {
		const holder = valueAt(before, holderPath) as PlainObject;
		assign(holder, newKey, holder[oldKey]);
		delete holder[oldKey];
		return before;
	});
}

/**
 * Runs a change and checks it: the new text is given back only if it says exactly what was asked.
 * @param expected Turns the value of the text into the one it must have after the change.
 */
export function edited(text: string, change: (body: string, dropped: DroppedComment[]) => string, expected: (before: Plain) => Plain): EditedText {
	const bom = bomLength(text);
	const body = text.substring(bom);
	const before: Plain = parseStrict(body);
	const droppedComments: DroppedComment[] = [];
	const after = change(body, droppedComments);
	if (after === body) {
		return { text, changed: false, droppedComments: [] };
	}
	let value: Plain | undefined;
	try {
		value = parseStrict(after);
	} catch {
		// not even readable: reported below
	}
	if (value === undefined || canonical(value) !== canonical(expected(before))) {
		throw new Error('This is a bug of ital8jsonc: the new text would not say what was asked. Nothing was changed');
	}
	return { text: text.substring(0, bom) + after, changed: true, droppedComments };
}

// ---- Paths ---------------------------------------------------------------------------------

function checkPath(path: JSONPath, canBeEmpty = false): void {
	if (!Array.isArray(path) || !path.every(segment => typeof segment === 'string' || (Number.isInteger(segment) && segment >= 0))) {
		throw new TypeError(`A path is an array of keys (strings) and indexes (integers from 0), not ${JSON.stringify(path)}`);
	}
	if (path.length === 0 && !canBeEmpty) {
		throw new TypeError('The path is empty: it must have at least a key or an index');
	}
}

function show(path: JSONPath): string {
	return path.length === 0 ? 'The root' : JSON.stringify(path);
}

function lastOf(path: JSONPath): Segment {
	return path[path.length - 1];
}

/** The property or the element, not its value. Two keys with the same name are refused, never chosen. */
function childAt(node: Node, segment: Segment): Node | undefined {
	if (typeof segment === 'number') {
		return node.type === 'array' ? node.children![segment] : undefined;
	}
	if (node.type !== 'object') {
		return undefined;
	}
	const found = node.children!.filter(property => property.children![0].value === segment);
	if (found.length > 1) {
		throw new Error(`The key ${JSON.stringify(segment)} is written ${found.length} times in the same object: it is not clear which one to change`);
	}
	return found[0];
}

function valueNode(item: Node): Node {
	return item.type === 'property' ? item.children![1] : item;
}

function nodeAt(root: Node, path: JSONPath): Node | undefined {
	let node: Node | undefined = root;
	for (const segment of path) {
		const item: Node | undefined = node && childAt(node, segment);
		node = item && valueNode(item);
	}
	return node;
}

function child(value: Plain, segment: Segment): Plain {
	return (value as PlainObject)[segment];
}

function valueAt(value: Plain, path: JSONPath): Plain {
	return path.reduce<Plain>(child, value);
}

function assign(holder: Plain, segment: Segment, value: Plain): void {
	setObjectProperty(holder as Record<string, unknown>, String(segment), value);
}

/** The value, inside the objects and arrays that the rest of the path asks for. */
function nest(path: JSONPath, from: number, value: Plain): Plain {
	for (let i = path.length - 1; i >= from; i--) {
		const segment = path[i];
		if (typeof segment === 'number') {
			if (segment !== 0) {
				throw new RangeError(`${show(path.slice(0, i))} does not exist: the first element of a new array is 0, not ${segment}`);
			}
			value = [value];
		} else {
			const holder: PlainObject = {};
			assign(holder, segment, value);
			value = holder;
		}
	}
	return value;
}

// ---- Replacing a value ---------------------------------------------------------------------

function replace(text: string, path: JSONPath, old: Plain, value: Plain, dropped: DroppedComment[]): string {
	if (canonical(old) === canonical(value)) {
		return text;
	}
	if (isObject(old) && isObject(value)) {
		return replaceObject(text, path, old, value, dropped);
	}
	if (Array.isArray(old) && Array.isArray(value)) {
		return replaceArray(text, path, old, value, dropped);
	}
	// Nothing in common: the old value goes away with the comments inside it.
	const root = parseTreeStrict(text);
	const node = nodeAt(root, path)!;
	const end = node.offset + node.length;
	dropped.push(...commentsIn(text, node.offset, end).map(comment => ({ path, text: comment })));
	const item = node.parent && node.parent.type === 'property' ? node.parent : node;
	const multiline = path.length === 0 || startsLine(text, item.offset) || countBreaks(text, node.offset, end) > 0;
	return splice(text, node.offset, end, print(value, readStyle(text, root), indentAt(text, node.offset), multiline));
}

function replaceObject(text: string, path: JSONPath, old: PlainObject, value: PlainObject, dropped: DroppedComment[]): string {
	const keys = Object.keys(value);
	for (const key of keys) {
		if (has(old, key)) {
			text = replace(text, [...path, key], old[key], value[key], dropped);
		}
	}
	// New keys go after the one that comes before them in the new value.
	for (let i = 0; i < keys.length; i++) {
		const first = i;
		while (i < keys.length && !has(old, keys[i])) {
			i++;
		}
		if (i > first) {
			const node = nodeAt(parseTreeStrict(text), path)!;
			const previous = first > 0 ? node.children!.indexOf(childAt(node, keys[first - 1])!) : -1;
			const place: Place = previous >= 0 ? { index: previous, side: 'after' } : { index: 0, side: 'before' };
			text = add(text, path, place, keys.slice(first, i).map(key => write(key, value[key])));
		}
	}
	for (const key of Object.keys(old)) {
		if (!has(value, key)) {
			text = remove(text, [...path, key]);
		}
	}
	return text;
}

/**
 * An element that is also in the new array keeps its comments, even in another position. The others are paired
 * one by one when, between two that stay, they are as many as before. If they are not, the old ones go away.
 * Their comments are declared, unless the new array has nothing new: then they were simply removed.
 */
function replaceArray(text: string, path: JSONPath, old: Plain[], value: Plain[], dropped: DroppedComment[]): string {
	const original = text;
	const slots = old.length > 0 ? readBox(text, nodeAt(parseTreeStrict(text), path)!).slots : [];
	const { stays, moved } = findSame(old.map(canonical), value.map(canonical)); // both: new index -> old index

	// The pairs, between two elements that stay.
	const found = new Set([...stays.values(), ...moved.values()]);
	const left = old.map((_, i) => i).filter(i => !found.has(i));
	const isNew = (j: number) => !stays.has(j) && !moved.has(j);
	const somethingNew = value.some((_, j) => isNew(j));
	for (let j = 0, nextLeft = 0; j <= value.length; j++) {
		// from here to the next element that stays
		const news: number[] = [];
		while (j < value.length && !stays.has(j)) {
			if (isNew(j)) {
				news.push(j);
			}
			j++;
		}
		const to = j < value.length ? stays.get(j)! : old.length;
		const olds: number[] = [];
		while (nextLeft < left.length && left[nextLeft] < to) {
			olds.push(left[nextLeft++]);
		}
		if (news.length === olds.length) {
			news.forEach((k, n) => stays.set(k, olds[n]));
		}
	}
	const kept = new Set(stays.values());
	for (const i of left) {
		if (!kept.has(i) && somethingNew) {
			dropped.push(...commentsIn(original, slots[i].start, slots[i].end).map(comment => ({ path: [...path, i], text: comment })));
		}
	}
	stays.forEach((i, j) => {
		text = replace(text, [...path, i], old[i], value[j], dropped);
	});

	// From the last to the first, so that the indexes still to be used do not change.
	const item = (j: number) => moved.has(j) ? copy(original, slots[moved.get(j)!]) : write(j, value[j]);
	let next = old.length;
	for (let j = value.length; j >= 0; j--) {
		const items: Item[] = [];
		while (j > 0 && !stays.has(j - 1)) {
			items.unshift(item(--j));
		}
		const previous = j > 0 ? stays.get(j - 1)! : -1;
		if (kept.size === 0 && items.length > 0) {
			// nothing stays: the last of the old ones shows how to write the new ones
			text = add(text, path, { index: old.length - 1, side: 'after' }, items);
			items.length = 0;
		}
		// The first one first: without the last element, the one before loses its comma, and what is written after it.
		for (let count = next - 1 - previous; count > 0; count--) {
			text = remove(text, [...path, previous + 1]);
		}
		if (items.length > 0) {
			text = add(text, path, previous >= 0 ? { index: previous, side: 'after' } : { index: 0, side: 'before' }, items);
		}
		next = previous;
	}
	return text;
}

/**
 * Finds the elements of the new array that are also in the old one, and tells those that keep their order from those
 * that have to be moved. Of all the ways to do it, it is one with the fewest moves.
 */
function findSame(old: string[], value: string[]): { stays: Map<number, number>; moved: Map<number, number> } {
	// What is equal at the start and at the end stays: so, among equal elements, the nearest is chosen.
	let start = 0;
	while (start < old.length && start < value.length && old[start] === value[start]) {
		start++;
	}
	let end = 0;
	while (end < old.length - start && end < value.length - start && old[old.length - 1 - end] === value[value.length - 1 - end]) {
		end++;
	}
	const places = new Map<string, number[]>();
	for (let i = old.length - end - 1; i >= start; i--) {
		places.set(old[i], places.get(old[i]) || []);
		places.get(old[i])!.push(i);
	}
	const pairs: [number, number][] = []; // new index, old index
	value.forEach((item, j) => {
		const i = j < start ? j : j >= value.length - end ? j - value.length + old.length : (places.get(item) || []).pop();
		if (i !== undefined) {
			pairs.push([j, i]);
		}
	});

	// The longest sequence of pairs with growing old indexes. `ends[n]` is the pair where the best one of length n + 1
	// ends: the one with the smallest index, so that it can be continued by most.
	const ends: number[] = [];
	const previous: number[] = [];
	pairs.forEach(([, i], pair) => {
		let low = 0;
		let high = ends.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (pairs[ends[middle]][1] < i) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		previous[pair] = low > 0 ? ends[low - 1] : -1;
		ends[low] = pair;
	});
	const stays = new Map<number, number>();
	for (let pair = ends.length > 0 ? ends[ends.length - 1] : -1; pair >= 0; pair = previous[pair]) {
		stays.set(...pairs[pair]);
	}
	return { stays, moved: new Map(pairs.filter(([j]) => !stays.has(j))) };
}

// ---- Adding --------------------------------------------------------------------------------

/** Next to which slot something is added. */
export interface Place {
	index: number;
	side: 'before' | 'after';
}

/** Something to add: what goes before the comma, and what goes after it. */
export interface Item {
	/** Whether it contains comments that end with the line, so it cannot be on one line with the rest. */
	needsLines: boolean;
	/** The value, if it is a new one. */
	value?: Plain;
	print(style: Style, indent: string, multiline: boolean): { head: string; tail: string };
}

function write(segment: Segment, value: Plain): Item {
	return {
		needsLines: false,
		value,
		print: (style, indent, multiline) => ({
			head: (typeof segment === 'string' ? printKey(segment, style) : '') + print(value, style, indent, multiline),
			tail: ''
		})
	};
}

/** An element as it is written in the text, with its comments. */
function copy(text: string, slot: Slot): Item {
	const beforeComma = text.substring(slot.start, slot.comma >= 0 ? slot.comma : slot.valueEnd);
	const afterComma = text.substring(slot.comma >= 0 ? slot.comma + 1 : slot.valueEnd, slot.end);
	const piece = slot.endsWithLineComment ? { head: beforeComma, tail: afterComma } : { head: beforeComma + afterComma, tail: '' };
	return { needsLines: slot.endsWithLineComment || countBreaks(text, slot.start, slot.end) > 0, print: () => piece };
}

function placeOf(text: string, holder: Node, path: JSONPath, options: InsertionOptions): Place {
	const segment = lastOf(path);
	const holderPath = path.slice(0, -1);
	const count = holder.children ? holder.children.length : 0;
	const { before, after } = options;
	const type = typeof segment === 'number' ? 'array' : 'object';
	if (holder.type !== type) {
		throw new Error(`${show(holderPath)} is not an ${type}: it cannot contain ${JSON.stringify(segment)}`);
	}
	if (before === undefined && after === undefined) {
		if (typeof segment === 'number' && segment > count) {
			throw new RangeError(`${show(holderPath)} has ${count} elements: the next one is ${count}, not ${segment}`);
		}
		return typeof segment === 'string' || segment === -1 || segment === count
			? { index: count - 1, side: 'after' }
			: { index: segment, side: 'before' };
	}
	if (type === 'array' || (before !== undefined && after !== undefined)) {
		throw new TypeError('Use only one of `before` and `after`, and only for a key: in an array the index says the position');
	}
	const key = before ?? after!;
	const index = holder.children!.indexOf(childAt(holder, key)!);
	if (index < 0) {
		throw new Error(`${show([...holderPath, key])} does not exist: nothing can be put next to it`);
	}
	return { index, side: before !== undefined ? 'before' : 'after' };
}

function add(text: string, path: JSONPath, place: Place, items: Item[]): string {
	const root = parseTreeStrict(text);
	return addTo(text, root, nodeAt(root, path)!, place, items);
}

/** Adds the items to an object or array of the tree. */
export function addTo(text: string, root: Node, node: Node, place: Place, items: Item[]): string {
	const style = readStyle(text, root);
	const box = readBox(text, node);
	if (box.slots.length === 0) {
		return fill(text, box, style, items);
	}
	const slot = box.slots[place.index];
	const needsLines = items.some(item => item.needsLines);

	if (place.side === 'before') {
		const ownLine = startsLine(text, slot.start);
		const indent = ownLine ? indentAt(text, slot.start) : indentOf(text, box, slot, style);
		const separator = ownLine || needsLines ? style.eol + indent : spaceBetween(text, box, style);
		const content = items.map(item => {
			const { head, tail } = item.print(style, indent, (ownLine || needsLines) && !fitsOnLine(text, box, slot, item.value));
			return head + ',' + tail + separator;
		}).join('');
		return splice(text, slot.start, slot.start, (needsLines && !ownLine ? separator : '') + content);
	}

	const next = skipBlanks(text, slot.end);
	const isLast = place.index === box.slots.length - 1;
	const breakAfter = countBreaks(text, slot.end, next) > 0;
	const multiline = needsLines || slot.endsWithLineComment || (isLast ? startsLine(text, slot.start) : breakAfter);
	const indent = indentOf(text, box, slot, style);
	const separator = multiline ? style.eol + indent : spaceBetween(text, box, style);
	const pieces = items.map(item => item.print(style, indent, multiline && !fitsOnLine(text, box, slot, item.value)));
	const content = pieces.map(({ head, tail }, i) => {
		return separator + head + (i < pieces.length - 1 || !isLast || slot.comma >= 0 ? ',' : '') + tail;
	}).join('');

	// The comma of the slot. On several lines it is right after the value, and a comment stays on its line. On one
	// line it is after the comments, or they would become comments of what follows.
	let own = text.substring(slot.valueEnd, slot.end);
	if (!multiline) {
		own = (slot.comma >= 0 ? splice(own, slot.comma - slot.valueEnd, slot.comma - slot.valueEnd + 1, '') : own) + ',';
	} else if (slot.comma < 0) {
		own = ',' + own;
	}
	const closesLine = needsLines && !breakAfter;
	const rest = closesLine ? style.eol + (isLast ? indentAt(text, node.offset) : indent) + text.substring(next) : text.substring(slot.end);
	return text.substring(0, slot.valueEnd) + own + content + rest;
}

/** Adds to an object or array that has nothing yet, except perhaps comments. */
function fill(text: string, box: Box, style: Style, items: Item[]): string {
	const { node, open, close } = box;
	const item = node.parent && node.parent.type === 'property' ? node.parent : node;
	const multiline = !node.parent || box.hasOwnComments || startsLine(text, item.offset) || countBreaks(text, open, close) > 0
		|| items.some(({ needsLines }) => needsLines);
	const outer = indentAt(text, node.offset);
	const indent = multiline ? outer + style.unit : outer;
	const pieces = items.map(({ print }) => print(style, indent, multiline));
	if (!multiline) {
		const padding = node.type === 'object' ? style.padding : '';
		return splice(text, open, close, padding + pieces.map(({ head }) => head).join(',' + spaceBetween(text, box, style)) + padding);
	}
	const content = pieces.map(({ head, tail }, i) => {
		return style.eol + indent + head + (i < pieces.length - 1 || style.trailingComma ? ',' : '') + tail;
	}).join('');
	// The comments that are already there stay below, away from the new values: they were not about them.
	const next = skipBlanks(text, open);
	const end = countBreaks(text, open, next) > 0 && box.hasOwnComments ? text.substring(open) : style.eol + outer + text.substring(next);
	return text.substring(0, open) + content + end;
}

/** Whether a new object, or array, goes on one line because the ones next to it do, and it is not deeper than them. */
function fitsOnLine(text: string, box: Box, slot: Slot, value: Plain | undefined): boolean {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const type = Array.isArray(value) ? 'array' : 'object';
	const example = [slot, ...box.slots].map(({ node }) => valueNode(node)).find(node => node.type === type && node.children!.length > 0);
	return !!example && countBreaks(text, example.offset, example.offset + example.length) === 0 && depth(value) <= nodeDepth(example);
}

function depth(value: Plain): number {
	return typeof value !== 'object' || value === null ? 0 : 1 + Math.max(0, ...Object.values(value).map(depth));
}

function nodeDepth(node: Node): number {
	return !node.children ? 0 : (node.type === 'property' ? 0 : 1) + Math.max(0, ...node.children.map(nodeDepth));
}

function indentOf(text: string, box: Box, slot: Slot, style: Style): string {
	const example = [slot, ...box.slots].find(({ node }) => startsLine(text, node.offset));
	return example ? indentAt(text, example.node.offset) : indentAt(text, box.node.offset) + style.unit;
}

/** What separates two values on the same line. */
function spaceBetween(text: string, box: Box, style: Style): string {
	for (let i = 1; i < box.slots.length; i++) {
		const space = text.substring(box.slots[i - 1].end, box.slots[i].start);
		if (/^[ \t]*$/.test(space)) {
			return space;
		}
	}
	return style.colon.endsWith(':') ? '' : ' ';
}

function printKey(key: string, style: Style): string {
	return (style.bareKeys && isIdentifier(key) ? key : JSON.stringify(key)) + style.colon;
}

function print(value: Plain, style: Style, indent: string, multiline: boolean): string {
	if (typeof value !== 'object' || value === null) {
		return JSON.stringify(value);
	}
	const isArray = Array.isArray(value);
	const [open, close] = isArray ? '[]' : '{}';
	const inner = indent + style.unit;
	const items = isArray
		? value.map(item => print(item, style, inner, multiline))
		: Object.keys(value).map(key => printKey(key, style) + print(value[key], style, inner, multiline));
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

// ---- Removing ------------------------------------------------------------------------------

function remove(text: string, path: JSONPath): string {
	const holder = nodeAt(parseTreeStrict(text), path.slice(0, -1))!;
	return removeFrom(text, holder, holder.children!.indexOf(childAt(holder, lastOf(path))!));
}

/**
 * Removes a child, with its comments, from an object or array of the tree.
 * @param asModify `modify` has two habits of its own: an object that becomes empty stays on two lines, and the last
 * value never has a comma, even if the text uses it.
 */
export function removeFrom(text: string, holder: Node, index: number, asModify = false): string {
	const box = readBox(text, holder);
	const slot = box.slots[index];
	const previous: Slot | undefined = box.slots[index - 1];
	if (box.slots.length === 1 && !box.hasOwnComments) {
		const lastLine = asModify && holder.type === 'object' && /(\r\n|\r|\n)[ \t]*$/.exec(text.substring(slot.end, box.close));
		return splice(text, holder.offset + 1, box.close, lastLine ? lastLine[0] : '');
	}

	const from = skipBlanksBack(text, slot.start);
	const to = skipBlanks(text, slot.end);
	const above = text.substring(from, slot.start);
	const below = text.substring(slot.end, to);
	const breaksAbove = countBreaks(above, 0, above.length);
	const breaksBelow = countBreaks(below, 0, below.length);
	const isFirst = from === box.open;
	const isLast = to === box.close;

	// What is left between the two neighbours. An empty line on either side stays: it can be what separates
	// the comment of a section from the next key.
	let gap: string;
	if (breaksAbove > 0 && breaksBelow > 0) {
		const useAbove = isFirst || (!isLast && breaksBelow === 1);
		gap = upToLastBreak(useAbove ? above : below) + afterLastBreak(below);
	} else if (breaksBelow > 0) {
		gap = below;
	} else if (breaksAbove > 0) {
		const joins = isLast && previous && previous.end === from && !previous.endsWithLineComment;
		gap = joins ? below : isLast ? upToLastBreak(above) + indentAt(text, holder.offset) : above;
	} else {
		gap = isLast ? below : above;
	}

	let before = text.substring(0, from);
	if (index === box.slots.length - 1 && (slot.comma < 0 || asModify) && previous) {
		before = splice(before, previous.comma, previous.comma + 1, ''); // it had a comma only because of the one that goes away
	}
	return before + gap + text.substring(to);
}

function afterLastBreak(blanks: string): string {
	return /[^\r\n]*$/.exec(blanks)![0];
}

function upToLastBreak(blanks: string): string {
	return blanks.substring(0, blanks.length - afterLastBreak(blanks).length);
}

function splice(text: string, from: number, to: number, content: string): string {
	return text.substring(0, from) + content + text.substring(to);
}
