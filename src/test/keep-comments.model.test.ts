/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { DroppedComment, EditedText } from '../index.js';
import { JSONPath } from '../main.js';
import { insertValue, parse, removeValue, renameKey, setValue, checkCount } from './extended.js';
import { Random, rounds } from './random.js';

// A second, much simpler implementation of the four operations, to compare with.
//
// It does not touch any text: it keeps a document as data, where each comment is stored in the thing it belongs to,
// changes the data, and writes everything again from scratch. The library must give the same text, to the character.

interface Style { eol: string; unit: string; trailingComma: boolean; compact: boolean; bareKeys: boolean; commaFirst: boolean }

type Value = string | Container; // a string is a scalar, as it is written
interface Container {
	isArray: boolean;
	multiline: boolean;
	/** Whether it is written with the commas at the start of the lines. The library never does it on its own. */
	commaFirst?: boolean;
	/** The comment on the line of the opening bracket. */
	open: string;
	entries: (Child | Free)[];
}
interface Child { key: string; value: Value; lead: string[]; trail: string }
/** Comments of nobody: a section, between two empty lines, or what is written below the last value. */
interface Free { free: string[]; isSection: boolean }

const isChild = (entry: Child | Free): entry is Child => !('free' in entry);
const children = (container: Container) => container.entries.filter(isChild);

const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

// ---- Writing the model ----

function writeKey(key: string, style: Style): string {
	const bare = style.bareKeys && /^[A-Za-z_$][\w$]*$/.test(key);
	return (bare ? key : JSON.stringify(key)) + (style.compact ? ':' : ': ');
}

function writeValue(value: Value, indent: string, style: Style): string {
	if (typeof value === 'string') {
		return value;
	}
	const [open, close] = value.isArray ? '[]' : '{}';
	if (value.entries.length === 0 && !value.open) {
		return open + close;
	}
	const inner = indent + style.unit;
	const last = children(value).pop();
	if (!value.multiline) {
		const pad = value.isArray || style.compact ? '' : ' ';
		return open + pad + children(value).map(child => {
			return child.lead.map(comment => comment + ' ').join('') + (value.isArray ? '' : writeKey(child.key, style))
				+ writeValue(child.value, inner, style) + (child.trail && ' ' + child.trail);
		}).join(style.compact ? ',' : ', ') + pad + close;
	}
	let text = open + (value.open && ' ' + value.open);
	value.entries.forEach((entry, i) => {
		const previous = value.entries[i - 1];
		const emptyLine = previous && [previous, entry].some(e => !isChild(e) && e.isSection);
		text += style.eol + (emptyLine ? style.eol : '');
		if (isChild(entry)) {
			const line = (value.isArray ? '' : writeKey(entry.key, style)) + writeValue(entry.value, inner, style);
			const first = value.commaFirst && entry !== children(value)[0] ? inner.substring(2) + ', ' : inner;
			const comma = !value.commaFirst && (entry !== last || style.trailingComma) ? ',' : '';
			text += entry.lead.map(comment => inner + comment + style.eol).join('') + first + line + comma + (entry.trail && ' ' + entry.trail);
		} else {
			text += entry.free.map(line => inner + line).join(style.eol);
		}
	});
	return text + style.eol + indent + close;
}

// ---- Making one ----

const KEYS = ['a', 'b', 'c', 'dd', 'a-b', 'true', '__proto__', 'x y', '//', '"q"', '1'];
const SCALARS = ['0', '1', '-2.5', 'true', 'false', 'null', '""', '"x"', '"// no"', '"/* no */"', '"}"', '"a, b"', '"\\"\\\\"'];

class Maker {
	private comments = 0;
	constructor(readonly random: Random, readonly style: Style) { }

	comment(kind: 'line' | 'inline'): string {
		const id = `#${this.comments++}.`; // with a dot: no one is the start of another
		const tricky = this.random.pick(['', ' "a": 1,', ' }', ' ]', ' {', ' it\'s', ' "', ' ,']);
		if (kind === 'inline' || this.random.once(3)) {
			const long = kind === 'line' && this.random.once(3) ? this.style.eol + '   more' : '';
			return `/*${id}${tricky}${long} */`;
		}
		return `//${id}${tricky}${this.random.pick(['', ' /* no', ' // no'])}`;
	}
	container(multiline: boolean, depth: number): Container {
		const { random } = this;
		const isArray = random.once(3);
		const keys = random.list(4, () => random.pick(KEYS)).filter((key, i, all) => all.indexOf(key) === i);
		const value: Container = { isArray, multiline, open: multiline && random.once(4) ? this.comment('line') : '', entries: [] };
		value.commaFirst = multiline && this.style.commaFirst;
		for (const key of keys) {
			if (multiline && random.once(4)) {
				value.entries.push({ free: this.lines(2), isSection: true });
			}
			value.entries.push({
				key,
				value: this.value(multiline, depth + 1),
				lead: multiline ? (random.once(3) ? this.lines(2) : []) : random.once(4) ? [this.comment('inline')] : [],
				trail: random.once(3) ? this.comment(multiline ? 'line' : 'inline') : ''
			});
		}
		if (multiline && random.once(5)) {
			value.entries.push({ free: this.lines(2), isSection: false });
		}
		if (value.entries.length === 0 && !value.open) {
			value.multiline = multiline;
		}
		return value;
	}
	value(inMultiline: boolean, depth: number): Value {
		if (depth > 3 || this.random.once(2)) {
			return this.random.pick(SCALARS);
		}
		const value = this.container(inMultiline && !this.random.once(3), depth);
		if (value.entries.length === 0 && !value.open) {
			value.multiline = inMultiline; // how it will be written when it gets something
		}
		return value;
	}
	private lines(max: number): string[] {
		return [this.comment('line'), ...this.random.list(max - 1, () => this.comment('line'))];
	}
	/** A document that always has an example of how each thing is written. */
	document(): Container {
		const root = this.container(true, 0);
		root.isArray = false;
		const inline: Container = { isArray: false, multiline: false, open: '', entries: [{ key: 'one', value: '1', lead: [], trail: '' }, { key: 'two', value: '2', lead: [], trail: '' }] };
		root.entries.unshift({ key: 'example', value: inline, lead: [], trail: '' });
		return root;
	}
	/** A value to write, as data and as the library should write it. */
	plain(depth = 0): unknown {
		const { random } = this;
		if (depth > 2 || random.once(2)) {
			return JSON.parse(random.pick(SCALARS));
		}
		if (random.once(2)) {
			return random.list(3, () => this.plain(depth + 1));
		}
		return Object.fromEntries(random.list(3, () => [random.pick(KEYS), this.plain(depth + 1)]));
	}
}

function fromPlain(value: unknown, multiline: boolean): Value {
	if (typeof value !== 'object' || value === null) {
		return JSON.stringify(value);
	}
	const entries = Object.entries(value).map(([key, item]) => ({ key, value: fromPlain(item, multiline), lead: [], trail: '' }));
	return { isArray: Array.isArray(value), multiline, open: '', entries };
}

// ---- The operations on the model ----

function allContainers(value: Value, path: JSONPath = []): { container: Container; path: JSONPath }[] {
	if (typeof value === 'string') {
		return [];
	}
	return [{ container: value, path }, ...children(value).flatMap((child, i) => allContainers(child.value, [...path, value.isArray ? i : child.key]))];
}

/** All the comments of a value, each one with the path of what it is about. */
function commentsOf(value: Value, path: JSONPath): DroppedComment[] {
	if (typeof value === 'string') {
		return [];
	}
	const own = (texts: string[], where: JSONPath) => texts.filter(text => text).map(text => ({ path: where, text }));
	let index = 0;
	return [...own([value.open], path), ...value.entries.flatMap(entry =>
		isChild(entry) ? commentsOfChild(entry, [...path, value.isArray ? index++ : entry.key]) : own(entry.free, path))];
}

function commentsOfChild(child: Child, path: JSONPath): DroppedComment[] {
	const own = (texts: string[]) => texts.filter(text => text).map(text => ({ path, text }));
	return [...own(child.lead), ...commentsOf(child.value, path), ...own([child.trail])];
}

function insertEntry(container: Container, child: Child, next: { before?: Child; after?: Child }): void {
	const { entries } = container;
	if (children(container).length <= 1) {
		container.commaFirst = false;
	}
	const at = next.before ? entries.indexOf(next.before) : next.after ? entries.indexOf(next.after) + 1 : 0;
	entries.splice(at, 0, child);
}

function removeEntry(container: Container, child: Child, inMultiline: boolean): void {
	container.entries.splice(container.entries.indexOf(child), 1);
	if (children(container).length <= 1) {
		container.commaFirst = false; // with one value there is no comma to see
	}
	if (container.entries.length === 0 && !container.open) {
		container.multiline = inMultiline;
	}
}

/** Makes a container say what the value says. Arrays must be already equal: they have a test of their own. */
function setObject(container: Container, value: Record<string, unknown>, inMultiline: boolean, path: JSONPath, dropped: DroppedComment[]): void {
	const original: Container = JSON.parse(JSON.stringify(container)); // new values are written as those that were there at the start
	for (const child of children(container)) {
		if (hasOwn(value, child.key)) {
			setChild(container, child, value[child.key], [...path, child.key], dropped);
		}
	}
	let neighbour: Child | undefined;
	let previous: Child | undefined;
	const known = children(container);
	const somethingNew = Object.keys(value).some(key => !known.some(child => child.key === key));
	const keys = Object.keys(value);
	const atEnd = 1 + Math.max(...keys.map((key, i) => known.some(child => child.key === key) ? i : -1));
	for (const [key, item] of Object.entries(value)) {
		let child = children(container).find(c => c.key === key);
		if (atEnd > 0 && key === keys[atEnd]) { // from here on they are all new: they go at the end of the text, too
			previous = known.filter(c => hasOwn(value, c.key)).pop()!;
			neighbour = children(original).find(c => c.key === previous!.key);
		}
		if (!child) {
			// in the place of those that go away there
			const all = children(container);
			for (let i = previous ? all.indexOf(previous) + 1 : 0; i < all.length && !hasOwn(value, all[i].key); i++) {
				previous = all[i];
				neighbour = children(original).find(c => c.key === previous!.key);
			}
			child = { key, value: newValue(original, neighbour || children(original)[0], item), lead: [], trail: '' };
			insertEntry(container, child, previous ? { after: previous } : { before: known[0] });
		} else {
			neighbour = children(original).find(c => c.key === key);
		}
		previous = child;
	}
	for (const child of children(container)) {
		if (!hasOwn(value, child.key)) {
			if (somethingNew) {
				dropped.push(...commentsOfChild(child, [...path, child.key])); // it may have been renamed
			}
			removeEntry(container, child, inMultiline);
		}
	}
}

function setChild(container: Container, child: Child, value: unknown, path: JSONPath, dropped: DroppedComment[]): void {
	const old = child.value;
	if (JSON.stringify(plainOf(old)) === JSON.stringify(value)) {
		return;
	}
	if (typeof old !== 'string' && !old.isArray && typeof value === 'object' && value !== null && !Array.isArray(value)) {
		setObject(old, value as Record<string, unknown>, container.multiline, path, dropped);
		return;
	}
	dropped.push(...commentsOf(old, path));
	// what was on one line stays on one line
	const wasOnOneLine = typeof old !== 'string' && children(old).length > 0 && !old.multiline;
	child.value = fromPlain(value, container.multiline && !wasOnOneLine);
}

function plainOf(value: Value): unknown {
	return parse(writeValue(value, '', { eol: '\n', unit: ' ', trailingComma: false, compact: false, bareKeys: false, commaFirst: false }));
}

/** A new value next to others: on one line if the nearest of the same kind is, and is at least as deep. */
function newValue(container: Container, near: Child | undefined, plain: unknown): Value {
	const deep = (value: Value): number => typeof value === 'string' ? 0 : 1 + Math.max(0, ...children(value).map(child => deep(child.value)));
	const value = fromPlain(plain, container.multiline);
	const example = [...near ? [near] : [], ...children(container)].map(child => child.value).find((other): other is Container =>
		typeof value !== 'string' && typeof other !== 'string' && other.isArray === value.isArray && children(other).length > 0);
	return example && !example.multiline && deep(value) <= deep(example) ? fromPlain(plain, false) : value;
}

/** Whether some array is to be replaced by a different array: the model cannot do that. */
function changesArray(old: unknown, value: any): boolean {
	if (Array.isArray(old) && Array.isArray(value)) {
		return JSON.stringify(old) !== JSON.stringify(value);
	}
	return typeof old === 'object' && old !== null && typeof value === 'object' && value !== null && !Array.isArray(old) && !Array.isArray(value)
		&& Object.entries(old).some(([key, item]) => hasOwn(value, key) && changesArray(item, value[key]));
}

// ---- The comparison ----

function eachDocument(count: number, run: (maker: Maker, document: Container, text: string) => void): void {
	for (let seed = 1; seed <= count; seed++) {
		const random = new Random(seed * 7919);
		const style: Style = {
			eol: random.pick(['\n', '\n', '\r\n', '\r']),
			unit: random.pick(['  ', '    ', '\t']),
			trailingComma: random.once(2),
			compact: random.once(5),
			bareKeys: random.once(3),
			commaFirst: false
		};
		if (random.once(4)) {
			// `  , "b": 2`: there is no last comma, and two spaces make place for the comma
			Object.assign(style, { commaFirst: true, trailingComma: false, unit: random.pick(['  ', '    ']) });
		}
		const maker = new Maker(random, style);
		const document = maker.document();
		run(maker, document, writeValue(document, '', style));
	}
}

function compare(name: string, before: string, run: () => EditedText, expected: Container, style: Style, dropped: DroppedComment[] = []): void {
	let result: EditedText | undefined;
	let thrown: unknown;
	try {
		result = run();
	} catch (error) {
		thrown = error;
	}
	const wanted = writeValue(expected, '', style);
	const inOrder = [...dropped].sort((a, b) => before.indexOf(a.text) - before.indexOf(b.text)); // the order of the text
	const sameDropped = result && JSON.stringify(result.droppedComments) === JSON.stringify(inOrder);
	if (!result || result.text !== wanted || !sameDropped) {
		throw new Error([name, 'from:', before, 'expected:', wanted, 'got:', result ? result.text : String(thrown),
			`dropped, expected: ${JSON.stringify(inOrder)}`, `dropped, got: ${JSON.stringify(result && result.droppedComments)}`].join('\n'));
	}
}

suite('keeping comments, compared with a model', () => {

	const DOCUMENTS = rounds(4000);

	/** Runs an operation on one random container of each document. */
	function onContainers(run: (maker: Maker, document: Container, text: string, target: { container: Container; path: JSONPath }) => void) {
		eachDocument(DOCUMENTS, (maker, document, text) => run(maker, document, text, maker.random.pick(allContainers(document))));
	}

	test('removeValue', () => {
		let count = 0;
		onContainers((maker, document, text, { container, path }) => {
			const all = children(container);
			// the example must stay, or there is nothing to learn the style from
			const index = path.length === 0 ? 1 + maker.random.below(Math.max(1, all.length - 1)) : maker.random.below(Math.max(1, all.length));
			if (path[0] === 'example' || !all[index]) {
				return;
			}
			const childPath = [...path, container.isArray ? index : all[index].key];
			removeEntry(container, all[index], inMultiline(document, path));
			compare(`removeValue ${JSON.stringify(childPath)}`, text, () => removeValue(text, childPath), document, maker.style);
			count++;
		});
		assert.ok(count > DOCUMENTS / 4, `only ${count} removals`);
	});

	test('insertValue and setValue of something new', () => {
		onContainers((maker, document, text, { container, path }) => {
			const { random } = maker;
			const all = children(container);
			const plain = maker.plain();
			const index = random.below(all.length + 1);
			const near = all[index];
			const child: Child = { key: 'new', value: newValue(container, near || all[all.length - 1], plain), lead: [], trail: '' };
			if (container.isArray) {
				insertEntry(container, child, near ? { before: near } : { after: all[all.length - 1] });
				const segment = !near && random.once(2) ? -1 : index;
				const run = !near && segment !== -1 && random.once(2) ? setValue : insertValue;
				compare(`${run.name} ${JSON.stringify([...path, segment])}`, text, () => run(text, [...path, segment], plain), document, maker.style);
				return;
			}
			const run = random.pick([setValue, insertValue]);
			const side = random.pick(['before', 'after'] as const);
			insertEntry(container, child, near ? { [side]: near } : { after: all[all.length - 1] });
			const options = near ? { [side]: near.key } : {};
			compare(`${run.name} ${JSON.stringify([...path, 'new'])} ${JSON.stringify(options)}`, text, () => run(text, [...path, 'new'], plain, options), document, maker.style);
		});
	});

	test('renameKey', () => {
		onContainers((maker, document, text, { container, path }) => {
			const child = maker.random.pick(children(container));
			if (container.isArray || !child) {
				return;
			}
			const oldPath = [...path, child.key];
			const newKey = maker.random.pick(['new', 'new-key', 'null', '{{x}}/**']);
			child.key = newKey;
			compare(`renameKey ${JSON.stringify(oldPath)} ${newKey}`, text, () => renameKey(text, oldPath, newKey), document, maker.style);
		});
	});

	test('setValue of something that exists', () => {
		onContainers((maker, document, text, { container, path }) => {
			const all = children(container);
			const child = maker.random.pick(all);
			const plain = maker.plain();
			if (!child || changesArray(plainOf(child.value), plain)) {
				return;
			}
			const childPath = [...path, container.isArray ? all.indexOf(child) : child.key];
			const dropped: DroppedComment[] = [];
			setChild(container, child, plain, childPath, dropped);
			compare(`setValue ${JSON.stringify(childPath)} ${JSON.stringify(plain)}`, text, () => setValue(text, childPath, plain), document, maker.style, dropped);
		});
	});

	test('setValue of the whole document, with some differences', () => {
		eachDocument(DOCUMENTS, (maker, document, text) => {
			const { random } = maker;
			const change = (value: any, depth = 0): any => {
				if (typeof value !== 'object' || value === null || Array.isArray(value)) {
					return random.once(4) && !Array.isArray(value) ? maker.plain(1) : value;
				}
				const entries = Object.entries(value).filter(([key]) => key === 'example' || !random.once(5))
					.map(([key, item]) => [key, key === 'example' ? item : change(item, depth + 1)] as [string, unknown]);
				for (const key of ['new', 'new 2', 'new3']) {
					if (random.once(4)) {
						entries.splice(depth === 0 ? 1 + random.below(entries.length) : random.below(entries.length + 1), 0, [key, maker.plain(1)]);
					}
				}
				return Object.fromEntries(entries);
			};
			const plain = change(parse(text));
			const dropped: DroppedComment[] = [];
			setObject(document, plain, true, [], dropped);
			compare(`setValue [] ${JSON.stringify(plain)}`, text, () => setValue(text, [], plain), document, maker.style, dropped);
		});
	});
});

suite('keeping the comments of the elements of an array', () => {

	// Here the text is simple, one element per line, and each comment names the element it is about.

	const EOL = '\n';
	interface Element { value: string; above: string[]; beside: string }

	function writeArray(elements: Element[], trailingComma: boolean): string {
		return ['[', ...elements.flatMap(({ value, above, beside }, i) => [
			...above, value + (i < elements.length - 1 || trailingComma ? ',' : '') + (beside && ' ' + beside)
		]).map(line => '  ' + line), ']'].join(EOL);
	}

	/** Reads it back line by line, without using the library. */
	function readArray(text: string): Element[] {
		const elements: Element[] = [];
		let above: string[] = [];
		for (const line of text.split(EOL).slice(1, -1).map(l => l.trim())) {
			const match = /^("[^"]*"|{.*?}),?(?: (\/\/.*))?$/.exec(line);
			if (match) {
				elements.push({ value: match[1], above, beside: match[2] || '' });
				above = [];
			} else {
				assert.match(line, /^\/\//, `unexpected line: ${line}\n${text}`);
				above.push(line);
			}
		}
		assert.deepStrictEqual(above, [], text);
		return elements;
	}

	test('each comment stays with its element, wherever it goes', () => {
		for (let seed = 1; seed <= rounds(6000); seed++) {
			const random = new Random(seed * 104729);
			const asObjects = random.once(3);
			const spell = (name: string) => asObjects ? `{ "id": "${name}" }` : `"${name}"`;
			const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].slice(0, 1 + random.below(7));
			const old = names.map((name): Element => ({
				value: spell(name),
				above: random.once(2) ? [`// above ${name}`, ...(random.once(3) ? [`// above ${name}, too`] : [])] : [],
				beside: random.once(2) ? `// beside ${name}` : ''
			}));
			const text = writeArray(old, random.once(2));

			const next = names.filter(() => !random.once(4));
			for (let i = random.below(3); i > 0 && next.length > 0; i--) { // some change place
				next.splice(random.below(next.length), 0, next.splice(random.below(next.length), 1)[0]);
			}
			for (const name of ['new 1', 'new 2'].slice(random.below(3))) {
				next.splice(random.below(next.length + 1), 0, name);
			}

			const result = setValue(text, [], next.map(name => JSON.parse(spell(name))));
			const explain = () => `seed ${seed}\n${text}\n${JSON.stringify(next)}\n${result.text}\n${JSON.stringify(result.droppedComments)}`;
			const after = next.length > 0 ? readArray(result.text) : [];
			assert.deepStrictEqual(after.map(e => e.value), next.map(spell), explain());

			const written = after.flatMap(e => [...e.above, e.beside]).filter(c => c);
			const dropped = result.droppedComments.map(c => c.text);
			for (const element of old) {
				const comments = [...element.above, element.beside].filter(c => c);
				const now = after.find(e => e.value === element.value);
				if (now) {
					assert.deepStrictEqual([now.above, now.beside], [element.above, element.beside], explain());
				} else if (comments.some(c => written.includes(c))) {
					// it was replaced one to one by a new element, in the same place
					const heir = after.find(e => e.above.includes(comments[0]) || e.beside === comments[0])!;
					assert.ok(heir.value.includes('new'), explain());
					assert.deepStrictEqual([heir.above, heir.beside], [element.above, element.beside], explain());
				} else {
					const replaced = next.some(name => name.startsWith('new'));
					assert.deepStrictEqual(comments.filter(c => dropped.includes(c)), replaced ? comments : [], explain());
				}
			}
			assert.strictEqual(new Set([...written, ...dropped]).size, written.length + dropped.length, explain()); // no comment twice
		}
	});
});

function inMultiline(document: Container, path: JSONPath): boolean {
	return path.length === 0 || allContainers(document).find(({ path: p }) => JSON.stringify(p) === JSON.stringify(path.slice(0, -1)))!.container.multiline;
}

suite('the extensions, in all of these', () => {

	test('there was enough to compare', () => checkCount(2000));
});
