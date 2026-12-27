/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { insertValue, JSONPath, Node, parseStrict, removeValue, setValue } from '../main.js';
import { commentsIn, countBreaks, readBox } from '../impl/layout.js';
import { parseTreeStrict } from '../impl/strict.js';
import { Random } from './random.js';

// Texts laid out in the worst possible way: comments and line breaks anywhere they are allowed, commas at the start of
// the line, several values on a line. There is no right layout to compare with, but whatever a comment was about
// before a change, it must be about the same thing after it.

class MessyText {
	private comments = 0;
	constructor(private random: Random) { }

	space(): string {
		return this.random.list(3, () => {
			switch (this.random.below(8)) {
				case 0: return `// #${this.comments++}#\n`;
				case 1: return `/* #${this.comments++}# */`;
				case 2: return `/* #${this.comments++}#\n */`;
				case 3: case 4: return '\n';
				default: return this.random.pick([' ', '  ', '\t']);
			}
		}).join('');
	}
	value(depth: number): string {
		const { random } = this;
		const kind = random.below(depth > 3 ? 1 : 3);
		if (kind === 0 && depth > 0) {
			return random.pick(['1', '"x"', 'null', '{}', '[]', '"// ,"']);
		}
		const isArray = kind === 1 && depth > 0;
		const keys = random.pick([['a'], ['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd'], []]);
		const items = keys.map(key => this.space() + (isArray ? '' : random.pick([key, `"${key}"`]) + this.space() + ':' + this.space()) + this.value(depth + 1) + this.space());
		const end = items.length > 0 && random.once(3) ? ',' + this.space() : items.length === 0 ? this.space() : '';
		return (isArray ? '[' : '{') + items.join(',') + end + (isArray ? ']' : '}');
	}
}

/** For each comment, what it is about. */
function owners(text: string): Map<string, string> {
	const found = new Map<string, string>();
	const give = (from: number, to: number, owner: unknown[]) => commentsIn(text, from, to).forEach(comment => found.set(/#\d+#/.exec(comment)![0], JSON.stringify(owner)));
	const visit = (node: Node, path: JSONPath) => {
		if (!node.children) {
			return;
		}
		give(node.offset, node.offset + node.length, [...path, { free: true }]);
		readBox(text, node).slots.forEach((slot, i) => {
			const slotPath = [...path, slot.node.type === 'property' ? slot.node.children![0].value : i];
			give(slot.start, slot.end, slotPath);
			visit(slot.node.type === 'property' ? slot.node.children![1] : slot.node, slotPath);
		});
	};
	visit(parseTreeStrict(text), []);
	return found;
}

function containers(node: Node, path: JSONPath = []): { node: Node; path: JSONPath }[] {
	const children = node.children || [];
	return node.type !== 'object' && node.type !== 'array' ? [] : [{ node, path }, ...children.flatMap((child, i) =>
		child.type === 'property' ? containers(child.children![1], [...path, child.children![0].value]) : containers(child, [...path, i]))];
}

suite('keeping comments in messy texts', () => {

	const TEXTS = 6000;

	function eachText(run: (random: Random, text: string, target: { node: Node; path: JSONPath }) => void): void {
		for (let seed = 1; seed <= TEXTS; seed++) {
			const random = new Random(seed * 15485863);
			const text = new MessyText(random).value(0);
			run(random, text, random.pick(containers(parseTreeStrict(text))));
		}
	}

	/** Compares the owners before and after, where `rename` gives the new path of an old one, or undefined if it goes away. */
	function sameOwners(what: string, before: string, after: string, rename: (path: JSONPath) => JSONPath | undefined): void {
		const expected = new Map<string, string>();
		for (const [comment, owner] of owners(before)) {
			const path = rename(JSON.parse(owner));
			if (path) {
				expected.set(comment, JSON.stringify(path));
			}
		}
		const now = owners(after);
		const wrong = [...new Set([...expected.keys(), ...now.keys()])].filter(comment => expected.get(comment) !== now.get(comment));
		if (wrong.length > 0) {
			throw new Error([what, before, '=>', after, ...wrong.map(c => `${c} should be about ${expected.get(c)}, is about ${now.get(c)}`)].join('\n'));
		}
	}
	const startsWith = (path: JSONPath, start: JSONPath) => start.every((segment, i) => path[i] === segment);

	/** The paths of the elements after an index, moved by one. */
	function shift(path: JSONPath, holder: JSONPath, from: number, by: number): JSONPath {
		const index = path[holder.length];
		return startsWith(path, holder) && typeof index === 'number' && index >= from ? [...holder, index + by, ...path.slice(holder.length + 1)] : path;
	}

	test('removeValue', () => {
		eachText((random, text, { node, path }) => {
			const index = random.below(Math.max(1, node.children!.length));
			const child = node.children![index];
			if (!child) {
				return;
			}
			const childPath = [...path, child.type === 'property' ? child.children![0].value : index];
			const [previous, slot] = [index - 1, index].map(i => readBox(text, node).slots[i]);
			if (previous && !node.children![index + 1] && slot.comma < 0 && countBreaks(text, previous.valueEnd, previous.comma) > 0) {
				// The comma of the one before goes away. It was on another line than its value, and what is written
				// after the comma stays there: it is still below the value, but no longer beside it.
				return;
			}
			const result = removeValue(text, childPath);
			sameOwners(`removeValue ${JSON.stringify(childPath)}`, text, result.text, owner =>
				startsWith(owner, childPath) ? undefined : node.type === 'array' ? shift(owner, path, index, -1) : owner);
		});
	});

	test('insertValue', () => {
		eachText((random, text, { node, path }) => {
			const count = node.children!.length;
			const index = random.below(count + 1);
			const value = random.pick([0, [], { k: [1] }]);
			if (node.type === 'array') {
				const result = insertValue(text, [...path, index], value);
				sameOwners(`insertValue ${JSON.stringify([...path, index])}`, text, result.text, owner => shift(owner, path, index, 1));
				return;
			}
			const near = node.children![index];
			const options = near ? { [random.pick(['before', 'after'])]: near.children![0].value } : {};
			const result = insertValue(text, [...path, 'new'], value, options);
			sameOwners(`insertValue ${JSON.stringify([...path, 'new'])} ${JSON.stringify(options)}`, text, result.text, owner => owner);
		});
	});

	test('setValue: a comment is kept, or declared, or was about something removed', () => {
		eachText((random, text) => {
			const change = (value: any): any => {
				if (random.once(5)) {
					return random.pick([5, 'new', [], {}, [7, 8], { a: 7, z: 8 }]);
				}
				if (typeof value !== 'object' || value === null) {
					return value;
				}
				if (Array.isArray(value)) {
					const items = value.filter(() => !random.once(5)).map(change);
					return random.once(4) ? items.reverse() : items;
				}
				return Object.fromEntries(Object.entries(value).filter(() => !random.once(5)).map(([key, item]) => [key, change(item)]));
			};
			const old = parseStrict(text);
			const value = change(old);
			const result = setValue(text, [], value);
			const explain = `${text}\n=> ${JSON.stringify(value)}\n${result.text}\n${JSON.stringify(result.droppedComments)}`;
			assert.deepStrictEqual(parseStrict(result.text), value, explain);

			const now = owners(result.text);
			const dropped = result.droppedComments.map(comment => /#\d+#/.exec(comment.text)![0]);
			assert.strictEqual(new Set([...now.keys(), ...dropped]).size, now.size + dropped.length, `twice: ${explain}`);
			for (const [comment, owner] of owners(text)) {
				if (!now.has(comment) && !dropped.includes(comment)) {
					// then something on its path, in the old value, is not in the new one
					const path: JSONPath = JSON.parse(owner).filter((segment: unknown) => typeof segment !== 'object');
					assert.ok(!sameAt(old, value, path), `lost ${comment}, about ${owner}: ${explain}`);
				}
			}
		});
	});
});

/** Whether the path leads, in both values, through the same containers to something that exists. */
function sameAt(old: any, value: any, path: JSONPath): boolean {
	for (const segment of path) {
		if (Array.isArray(old) !== Array.isArray(value) || typeof value !== 'object' || value === null || Array.isArray(old)) {
			return false;
		}
		if (!Object.prototype.hasOwnProperty.call(value, segment)) {
			return false;
		}
		old = old[segment];
		value = value[segment];
	}
	return true;
}
