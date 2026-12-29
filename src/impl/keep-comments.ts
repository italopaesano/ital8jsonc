/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { DroppedComment, EditedText, InsertionOptions, Node, Segment } from '../main.js';
import { editError, show } from './errors.js';
import { Box, commentsIn, countBreaks, indentAt, lineStarts, readBox, readStyle, Slot, startsLine, Style, writeBox } from './layout.js';
import { isIdentifier, setObjectProperty } from './parser.js';
import { addSlots, Item, movedItem, newItem, newSlot, Place, removeSlot } from './pieces.js';
import { bomLength, MAX_DEPTH, parseStrict, parseTreeStrict } from './strict.js';
import { Comparison, depth, has, isObject, Plain, PlainObject, print, toPlain } from './values.js';

// The functions that change a text and keep its comments.
//
// The way to keep a comment is not to write its surroundings again: only what changes is replaced, down to the single
// value. The text is read once. An object or array where something changes is taken to pieces, and put together again.

type Path = readonly Segment[];

/** What all the steps of one change have in common. */
class Change {
	readonly root: Node;
	readonly comparison = new Comparison();
	private readonly lost: { from: number; comment: DroppedComment }[] = [];
	private knownStyle?: Style;
	private lines?: number[];

	constructor(readonly text: string, readonly before: Plain) {
		this.root = parseTreeStrict(text);
	}
	get style(): Style {
		return this.knownStyle = this.knownStyle || readStyle(this.text, this.root);
	}
	/** The blanks at the start of the line of a node. On one long line there can be thousands of them. */
	indentOf(node: Node): string {
		this.lines = this.lines || lineStarts(this.text);
		let low = 0;
		let high = this.lines.length;
		while (high - low > 1) {
			const middle = (low + high) >> 1;
			if (this.lines[middle] <= node.offset) {
				low = middle;
			} else {
				high = middle;
			}
		}
		return indentAt(this.text, node.offset, this.lines[low]);
	}
	/** An object or an array, in pieces. */
	open(node: Node): Box {
		return readBox(this.text, node, this.indentOf(node));
	}
	/** The whole text, with something else in the place of a node. */
	with(node: Node, content: string): string {
		return this.text.substring(0, node.offset) + content + this.text.substring(node.offset + node.length);
	}
	/** Declares the comments inside a value that goes away, each one with the path of what it is about. */
	dropInside(node: Node, path: Path, from = node.offset): void {
		if (node.type !== 'object' && node.type !== 'array') {
			return;
		}
		const box = this.open(node);
		this.drop(box.open, path, from);
		box.slots.forEach((slot, i) => {
			this.drop(slot.gap, path, from);
			this.dropSlot(slot, [...path, slot.name ?? i], from);
		});
		this.drop(box.tail, path, from);
	}
	dropSlot(slot: Slot, path: Path, from = slot.node!.offset): void {
		this.drop(slot.lead + slot.leadingComma + slot.key, path, from);
		this.dropInside(slot.node!, path, from);
		this.drop(slot.beforeComma + '\n' + slot.afterComma, path, from);
	}
	private drop(text: string, path: Path, from: number): void {
		for (const comment of commentsIn(text)) {
			this.lost.push({ from, comment: { path: [...path], text: comment } });
		}
	}
	/** What has been declared, in the order of the text. */
	get dropped(): DroppedComment[] {
		return this.lost.sort((a, b) => a.from - b.from).map(({ comment }) => comment);
	}
}

// ---- The four operations -------------------------------------------------------------------

export function setValue(text: string, path: Path, value: unknown, options?: InsertionOptions): EditedText {
	checkPath(path, true);
	checkOptions(options);
	const plain = toPlain(value);
	checkDepth(path, plain);
	return edited(text, change => {
		let node = change.root;
		for (let i = 0; i < path.length; i++) {
			const item = childAt(node, path[i]);
			if (!item) {
				return add(change, node, path.slice(0, i + 1), options, newItem(path[i], nest(path, i + 1, plain)));
			}
			node = valueNode(item);
		}
		return change.with(node, rewrite(change, node, valueAt(change.before, path), plain, path));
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

export function insertValue(text: string, path: Path, value: unknown, options?: InsertionOptions): EditedText {
	const atEnd = Array.isArray(path) && lastOf(path) === -1;
	checkPath(atEnd ? [...path.slice(0, -1), 0] : path);
	checkOptions(options);
	const plain = toPlain(value);
	checkDepth(path, plain);
	const holderPath = path.slice(0, -1);
	const last = lastOf(path);
	return edited(text, change => {
		const holder = nodeAt(change.root, holderPath);
		if (!holder) {
			throw editError('PathNotFound', `${show(holderPath)} does not exist: nothing can be inserted in it`);
		}
		if (typeof last === 'string' && childAt(holder, last)) {
			throw editError('KeyExists', `${show(path)} already exists`);
		}
		return add(change, holder, path, options, newItem(last, plain));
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

export function removeValue(text: string, path: Path): EditedText {
	checkPath(path);
	return edited(text, change => {
		const holder = nodeAt(change.root, path.slice(0, -1));
		const item = holder && childAt(holder, lastOf(path));
		if (!holder || !item) {
			return change.text;
		}
		const box = change.open(holder);
		removeSlot(box, box.slots[holder.children!.indexOf(item)]);
		return change.with(holder, writeBox(box));
	}, before => {
		const holder = valueAt(before, path.slice(0, -1));
		if (Array.isArray(holder)) {
			holder.splice(lastOf(path) as number, 1);
		} else {
			delete (holder as PlainObject)[lastOf(path)];
		}
		return before;
	});
}

export function renameKey(text: string, path: Path, newKey: string): EditedText {
	checkPath(path);
	const oldKey = lastOf(path);
	if (typeof oldKey !== 'string') {
		throw editError('InvalidPath', `Only a key can be renamed, and ${show(path)} is an element of an array`);
	}
	if (typeof newKey !== 'string') {
		throw editError('InvalidValue', `The new name of a key must be a string, not ${typeof newKey}`);
	}
	const holderPath = path.slice(0, -1);
	return edited(text, change => {
		const holder = nodeAt(change.root, holderPath);
		const property = holder && childAt(holder, oldKey);
		if (!holder || !property || newKey === oldKey) {
			return change.text;
		}
		if (childAt(holder, newKey)) {
			throw editError('KeyExists', `${show([...holderPath, newKey])} already exists: with two keys of the same name, one of the values would be lost`);
		}
		const key = property.children![0];
		// The quotes stay as they are, unless the old name had them only because it could not do without.
		const wasBare = change.text[key.offset] !== '"' || (!isIdentifier(oldKey) && change.style.bareKeys);
		return change.with(key, wasBare && isIdentifier(newKey) ? newKey : JSON.stringify(newKey));
	}, before => {
		const holder = valueAt(before, holderPath) as PlainObject;
		assign(holder, newKey, holder[oldKey]);
		delete holder[oldKey];
		return before;
	});
}

/**
 * Runs a change and checks it: the new text is given back only if it says exactly what was asked.
 * @param run Gives the new text, or the same one if there is nothing to change.
 * @param expected Turns the value of the text into the one it must have after the change.
 */
export function edited(text: string, run: (change: Change) => string, expected: (before: Plain) => Plain): EditedText {
	const bom = bomLength(text);
	const body = text.substring(bom);
	const before: Plain = parseStrict(body);
	const change = new Change(body, before);
	const after = run(change);
	if (after === body) {
		return { text, changed: false, droppedComments: [] };
	}
	let value: Plain | undefined;
	try {
		value = parseStrict(after);
	} catch {
		// not even readable: reported below
	}
	if (value === undefined || !new Comparison().areEqual(value, expected(before))) {
		throw editError('InternalError', 'This is a bug of ital8jsonc: the new text would not say what was asked. Nothing was changed');
	}
	return { text: text.substring(0, bom) + after, changed: true, droppedComments: change.dropped };
}

function add(change: Change, holder: Node, path: Path, options: InsertionOptions | undefined, item: Item): string {
	const { index, side } = placeOf(holder, path, options);
	const box = change.open(holder);
	addSlots(box, { slot: box.slots[index], side }, [item], change.style);
	return change.with(holder, writeBox(box));
}

// ---- Paths and options ---------------------------------------------------------------------

function checkPath(path: Path, canBeEmpty = false): void {
	if (!Array.isArray(path) || !path.every(segment => typeof segment === 'string' || (Number.isInteger(segment) && segment >= 0))) {
		const hint = Array.isArray(path) && lastOf(path) === -1 ? ' (only insertValue takes -1, for the end of an array)' : '';
		throw editError('InvalidPath', `A path is an array of keys (strings) and indexes (integers from 0), not ${JSON.stringify(path)}${hint}`);
	}
	if (path.length === 0 && !canBeEmpty) {
		throw editError('InvalidPath', 'The path is empty: it must have at least a key or an index');
	}
}

/** Without this, a text that nobody could read again would come out: the check at the end would call it a bug. */
function checkDepth(path: Path, plain: Plain): void {
	if (path.length + depth(plain) > MAX_DEPTH) {
		throw editError('InvalidValue', `The text would have more than ${MAX_DEPTH} levels, one inside the other`);
	}
}

function checkOptions(options: InsertionOptions | undefined): void {
	for (const [name, value] of Object.entries(options || {})) {
		if (name !== 'before' && name !== 'after') {
			throw editError('InvalidOptions', `There is no option ${JSON.stringify(name)}: only "before" and "after"`);
		}
		if (value !== undefined && typeof value !== 'string') {
			throw editError('InvalidOptions', `The option "${name}" is the name of a key, not ${JSON.stringify(value)}`);
		}
	}
}

function lastOf(path: Path): Segment {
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
		throw duplicateKey(segment, found.length);
	}
	return found[0];
}

function duplicateKey(key: string, count: number): Error {
	return editError('DuplicateKey', `The key ${JSON.stringify(key)} is written ${count} times in the same object: it is not clear which one to change`);
}

function valueNode(item: Node): Node {
	return item.type === 'property' ? item.children![1] : item;
}

function nodeAt(root: Node, path: Path): Node | undefined {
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

function valueAt(value: Plain, path: Path): Plain {
	return path.reduce<Plain>(child, value);
}

function assign(holder: Plain, segment: Segment, value: Plain): void {
	setObjectProperty(holder as Record<string, unknown>, String(segment), value);
}

/** The value, inside the objects and arrays that the rest of the path asks for. */
function nest(path: Path, from: number, value: Plain): Plain {
	for (let i = path.length - 1; i >= from; i--) {
		const segment = path[i];
		if (typeof segment === 'number') {
			if (segment !== 0) {
				throw editError('IndexOutOfRange', `${show(path.slice(0, i))} does not exist: the first element of a new array is 0, not ${segment}`);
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

/** Next to which child something new goes. */
function placeOf(holder: Node, path: Path, options: InsertionOptions = {}): { index: number; side: Place['side'] } {
	const segment = lastOf(path);
	const holderPath = path.slice(0, -1);
	const count = holder.children ? holder.children.length : 0;
	const { before, after } = options;
	const type = typeof segment === 'number' ? 'array' : 'object';
	if (holder.type !== type) {
		throw editError('NotAContainer', `${show(holderPath)} is not an ${type}: it cannot contain ${JSON.stringify(segment)}`);
	}
	if (before === undefined && after === undefined) {
		if (typeof segment === 'number' && segment > count) {
			throw editError('IndexOutOfRange', `${show(holderPath)} has ${count} elements: the next one is ${count}, not ${segment}`);
		}
		return typeof segment === 'string' || segment === -1 || segment === count
			? { index: count - 1, side: 'after' }
			: { index: segment, side: 'before' };
	}
	if (type === 'array' || (before !== undefined && after !== undefined)) {
		throw editError('InvalidOptions', 'Use only one of "before" and "after", and only for a key: in an array the index says the position');
	}
	const key = before ?? after!;
	const index = holder.children!.indexOf(childAt(holder, key)!);
	if (index < 0) {
		throw editError('PathNotFound', `${show([...holderPath, key])} does not exist: nothing can be put next to it`);
	}
	return { index, side: before !== undefined ? 'before' : 'after' };
}

// ---- Replacing a value ---------------------------------------------------------------------

/** A slot that must have another value. */
interface Task {
	slot: Slot;
	node: Node;
	old: Plain;
	value: Plain;
	path: Path;
}

/**
 * The new text of a node, to have another value.
 *
 * What is inside of what is a list of things to do, and not a function that calls itself: there can be many levels.
 */
function rewrite(change: Change, node: Node, old: Plain, value: Plain, path: Path): string {
	const { text } = change;
	const result = newSlot(undefined, '', text.substring(node.offset, node.offset + node.length));
	const todo: Task[] = [{ slot: result, node, old, value, path }];
	const boxes: [Slot, Box][] = [];
	for (const task of todo) { // the loop also visits what is added on the way
		if (change.comparison.areEqual(task.old, task.value)) {
			continue;
		}
		if ((isObject(task.old) && isObject(task.value)) || (Array.isArray(task.old) && Array.isArray(task.value))) {
			const box = change.open(task.node);
			boxes.push([task.slot, box]);
			if (isObject(task.old)) {
				rewriteObject(change, box, task.old, task.value as PlainObject, task.path, todo);
			} else {
				rewriteArray(change, box, task.old as Plain[], task.value as Plain[], task.path, todo);
			}
		} else {
			task.slot.value = replace(change, task);
		}
	}
	// What is inside comes after what it is inside of.
	for (const [slot, box] of boxes.reverse()) {
		slot.value = writeBox(box);
	}
	return result.value;
}

/** Another value, that has nothing in common with the old one: that one goes away with the comments inside it. */
function replace(change: Change, { slot, node, value, path }: Task): string {
	change.dropInside(node, path);
	const item = node.parent && node.parent.type === 'property' ? node.parent : node;
	const isAlone = !node.parent || startsLine(change.text, item.offset);
	// What was on several lines stays so, and what was on one line too. A scalar says nothing: it depends on its place.
	const wasOnLines = countBreaks(slot.value) > 0;
	const wasOnOneLine = !!node.children && node.children.length > 0 && !wasOnLines;
	return print(value, change.style, change.indentOf(node), wasOnLines || (isAlone && !wasOnOneLine));
}

function rewriteObject(change: Change, box: Box, old: PlainObject, value: PlainObject, path: Path, todo: Task[]): void {
	const count = new Map<string, number>();
	for (const { name } of box.slots) {
		count.set(name!, (count.get(name!) || 0) + 1);
	}
	const slots = new Map<string, Slot>();
	let last: Slot | undefined; // of those that stay
	for (const slot of box.slots) {
		const name = slot.name!;
		const isChanged = !has(value, name) || !change.comparison.areEqual(old[name], value[name]);
		if (isChanged && count.get(name)! > 1) {
			throw duplicateKey(name, count.get(name)!);
		}
		if (isChanged && has(value, name)) {
			todo.push({ slot, node: slot.node!, old: old[name], value: value[name], path: [...path, name] });
		}
		slots.set(name, slot);
		last = has(value, name) ? slot : last;
	}

	// New keys go after the one that comes before them in the new value. Those at the end go at the end, also if the text
	// has another order: JavaScript puts the keys that are numbers before the others.
	const keys = Object.keys(value);
	let somethingNew = false;
	for (let i = 0; i < keys.length; i++) {
		const first = i;
		while (i < keys.length && !has(old, keys[i])) {
			i++;
		}
		if (i > first) {
			somethingNew = true;
			const place: Place = first > 0
				? { slot: i === keys.length ? last : slots.get(keys[first - 1]), side: 'after' }
				: { slot: box.first, side: 'before' };
			addSlots(box, place, keys.slice(first, i).map(key => newItem(key, value[key])), change.style);
		}
	}
	for (const slot of box.slots) {
		if (!has(value, slot.name!)) {
			if (somethingNew) { // it may have been renamed
				change.dropSlot(slot, [...path, slot.name!]);
			}
			removeSlot(box, slot);
		}
	}
}

/**
 * An element that is also in the new array keeps its comments, even in another position. The others are paired
 * one by one when, between two that stay, they are as many as before. If they are not, the old ones go away: see `align`.
 * Their comments are declared, unless the new array has nothing new: then they were simply removed.
 */
function rewriteArray(change: Change, box: Box, old: Plain[], value: Plain[], path: Path, todo: Task[]): void {
	const before = old.map(item => change.comparison.nameOf(item));
	const after = value.map(item => change.comparison.nameOf(item));
	const { stays, moved } = align(before, after); // both: new index -> old index
	const items = new Map<number, Item>();
	for (const [j, i] of moved) {
		items.set(j, movedItem(box.slots[i]));
	}

	const found = new Set([...stays.values(), ...moved.values()]);
	const somethingNew = hasMore(before, after);
	old.forEach((_, i) => {
		if (!found.has(i) && somethingNew) {
			change.dropSlot(box.slots[i], [...path, i]);
		}
	});
	for (const [j, i] of stays) {
		if (before[i] !== after[j]) {
			todo.push({ slot: box.slots[i], node: box.slots[i].node!, old: old[i], value: value[j], path: [...path, i] });
		}
	}

	// What is between two that stay goes away, and what is new comes in its place. From the end, where the commas are.
	let next = old.length;
	for (let j = value.length; j >= 0; j--) {
		const added: Item[] = [];
		while (j > 0 && !stays.has(j - 1)) {
			j--;
			added.push(items.get(j) || newItem(j, value[j]));
		}
		added.reverse();
		const previous = j > 0 ? stays.get(j - 1)! : -1;
		if (stays.size === 0 && added.length > 0) {
			// nothing stays: the last of the old ones shows how to write the new ones
			addSlots(box, { slot: box.slots[old.length - 1], side: 'after' }, added, change.style);
			added.length = 0;
		}
		// The first one first: without the last element, the one before loses its comma, and what is written after it.
		for (let i = previous + 1; i < next; i++) {
			removeSlot(box, box.slots[i]);
		}
		if (added.length > 0) {
			addSlots(box, previous >= 0 ? { slot: box.slots[previous], side: 'after' } : { slot: box.first, side: 'before' }, added, change.style);
		}
		next = previous;
	}
}

/** Whether there is something that was not there, or was there fewer times. */
function hasMore(old: string[], value: string[]): boolean {
	const count = new Map<string, number>();
	for (const item of old) {
		count.set(item, (count.get(item) || 0) + 1);
	}
	return value.some(item => {
		const left = count.get(item) || 0;
		count.set(item, left - 1);
		return left <= 0;
	});
}

/**
 * Tells which element of the new array is which of the old one: those that stay in their order, with the same value or
 * with another one, and those that have been moved.
 *
 * An element is recognized in another place only if there is no other one with the same value: among many that are equal,
 * nobody can say which one has moved, and what is in its place is taken as staying there.
 */
function align(old: string[], value: string[]): { stays: Map<number, number>; moved: Map<number, number> } {
	const stays = new Map<number, number>();
	const moved = new Map<number, number>();
	const range = (length: number) => Array.from({ length }, (_, i) => i);
	const todo: [number[], number[]][] = [[range(old.length), range(value.length)]];
	for (let pair = todo.pop(); pair; pair = todo.pop()) {
		let [olds, news] = pair;

		// What is equal at the start and at the end stays.
		let start = 0;
		while (start < olds.length && start < news.length && old[olds[start]] === value[news[start]]) {
			stays.set(news[start], olds[start++]);
		}
		let end = 0;
		while (end < olds.length - start && end < news.length - start && old[olds[olds.length - 1 - end]] === value[news[news.length - 1 - end]]) {
			stays.set(news[news.length - 1 - end], olds[olds.length - 1 - end++]);
		}
		olds = olds.slice(start, olds.length - end);
		news = news.slice(start, news.length - end);
		if (olds.length === 0 || news.length === 0) {
			continue;
		}

		// Values that are there once before and once after: they are the same element.
		const once = (indexes: number[], from: string[]) => {
			const places = new Map<string, number>(); // -1: more than once
			indexes.forEach((index, n) => places.set(from[index], places.has(from[index]) ? -1 : n));
			return places;
		};
		const before = once(olds, old);
		const after = once(news, value);
		const same: [number, number][] = []; // positions in news and in olds
		news.forEach((j, n) => {
			const place = before.get(value[j]);
			if (place !== undefined && place >= 0 && after.get(value[j]) === n) {
				same.push([n, place]);
			}
		});
		if (same.length > 0) {
			const inOrder = longestGrowing(same.map(([, place]) => place));
			const gone = new Set<number>();
			same.forEach(([n, place], k) => {
				(inOrder.has(k) ? stays : moved).set(news[n], olds[place]);
				if (!inOrder.has(k)) {
					gone.add(place);
				}
			});
			// Then the parts between two that stay, without what has gone somewhere else.
			let [fromOld, fromNew] = [0, 0];
			for (const [n, place] of [...same.filter((_, k) => inOrder.has(k)), [news.length, olds.length]]) {
				todo.push([
					olds.slice(fromOld, place).filter((_, k) => !gone.has(fromOld + k)),
					news.slice(fromNew, n).filter(j => !moved.has(j))
				]);
				[fromOld, fromNew] = [place + 1, n + 1];
			}
			continue;
		}

		if (olds.length === news.length) {
			news.forEach((j, n) => stays.set(j, olds[n]));
		} else {
			// Only repeated values, and not as many as before: the longest part that is equal, in the same order.
			const common = commonPart(olds.map(i => old[i]), news.map(j => value[j]));
			if (common.length > 0) {
				let [fromOld, fromNew] = [0, 0];
				for (const [n, m] of [...common, [olds.length, news.length]]) {
					if (n < olds.length) {
						stays.set(news[m], olds[n]);
					}
					todo.push([olds.slice(fromOld, n), news.slice(fromNew, m)]);
					[fromOld, fromNew] = [n + 1, m + 1];
				}
			}
		}
	}

	settle(old, value, stays, moved);
	return { stays, moved };
}

/**
 * What is left alone, before or after, looks for one that is equal. It can also take it from two that are different and
 * were together only because of their position: no comment is lost while there is still a value it can be about.
 */
function settle(old: string[], value: string[], stays: Map<number, number>, moved: Map<number, number>): void {
	const aloneOld = new Waiting(old);
	const aloneNew = new Waiting(value);
	const changedOld = new Waiting(old);
	const changedNew = new Waiting(value);
	const found = new Set(moved.values());
	const partner = new Map<number, number>(); // old index -> new index, of those that have changed
	for (const [j, i] of stays) {
		found.add(i);
		if (old[i] !== value[j]) {
			partner.set(i, j);
			changedOld.add(i);
			changedNew.add(j);
		}
	}
	const alone: { index: number; isNew: boolean }[] = [
		...old.map((_, index) => ({ index, isNew: false })).filter(({ index }) => !found.has(index)),
		...value.map((_, index) => ({ index, isNew: true })).filter(({ index }) => !stays.has(index) && !moved.has(index))
	];
	for (const { index, isNew } of alone) { // the loop also visits what is added on the way
		const text = isNew ? value[index] : old[index];
		let other = (isNew ? aloneOld : aloneNew).take(text);
		if (other === undefined) {
			const isStillChanged = isNew ? (i: number) => partner.has(i) : (j: number) => stays.has(j);
			other = (isNew ? changedOld : changedNew).take(text, isStillChanged);
			if (other !== undefined) {
				const [i, j] = isNew ? [other, partner.get(other)!] : [stays.get(other)!, other];
				stays.delete(j);
				partner.delete(i);
				alone.push(isNew ? { index: j, isNew } : { index: i, isNew });
			}
		}
		if (other === undefined) {
			(isNew ? aloneNew : aloneOld).add(index);
		} else if (isNew) {
			moved.set(index, other);
		} else {
			moved.set(other, index);
		}
	}
}

/** Positions that wait for another one with the same text. */
class Waiting {
	private readonly places = new Map<string, { list: number[]; next: number }>();

	constructor(private readonly texts: string[]) { }

	add(index: number): void {
		const places = this.places.get(this.texts[index]);
		if (places) {
			places.list.push(index);
		} else {
			this.places.set(this.texts[index], { list: [index], next: 0 });
		}
	}
	/** The first one, that does not wait any more. */
	take(text: string, isValid: (index: number) => boolean = () => true): number | undefined {
		const places = this.places.get(text);
		while (places && places.next < places.list.length) {
			const index = places.list[places.next++];
			if (isValid(index)) {
				return index;
			}
		}
		return undefined;
	}
}

/** The positions of the longest sequence of growing numbers. */
function longestGrowing(numbers: number[]): Set<number> {
	// `ends[n]` is where the best sequence of length n + 1 ends: the one with the smallest number, so that it can be
	// continued by most.
	const ends: number[] = [];
	const previous: number[] = [];
	numbers.forEach((number, position) => {
		let low = 0;
		let high = ends.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (numbers[ends[middle]] < number) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		previous[position] = low > 0 ? ends[low - 1] : -1;
		ends[low] = position;
	});
	const longest = new Set<number>();
	for (let position = ends.length > 0 ? ends[ends.length - 1] : -1; position >= 0; position = previous[position]) {
		longest.add(position);
	}
	return longest;
}

/** The longest list of equal elements in the same order: positions in the first one and in the second one. */
function commonPart(old: string[], value: string[]): [number, number][] {
	const width = value.length + 1;
	if ((old.length + 1) * width > 4e6) {
		return []; // too many to compare each one with each other: they are taken as different
	}
	const longest = new Uint32Array((old.length + 1) * width);
	for (let i = old.length - 1; i >= 0; i--) {
		for (let j = value.length - 1; j >= 0; j--) {
			longest[i * width + j] = old[i] === value[j]
				? longest[(i + 1) * width + j + 1] + 1
				: Math.max(longest[(i + 1) * width + j], longest[i * width + j + 1]);
		}
	}
	const common: [number, number][] = [];
	for (let i = 0, j = 0; i < old.length && j < value.length;) {
		if (old[i] === value[j]) {
			common.push([i++, j++]);
		} else if (longest[(i + 1) * width + j] >= longest[i * width + j + 1]) {
			i++;
		} else {
			j++;
		}
	}
	return common;
}
