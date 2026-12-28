/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { createScanner, findNodeAtLocation, getLocation, getNodePath, JSONPath, JSONVisitor, Node, parseTree, Segment, SyntaxKind, visit } from '../main.js';
import { Random, rounds } from './random.js';

// Properties that must hold for any text. They watch over the fixes taken from the pull requests of jsonc-parser, each of
// which has its own examples in the other files.

suite('scanner, on random texts', () => {

	const PIECES = ['\n', '\r\n', '\r', ' ', '\t', '1', '-2.5e3', '"x"', '"\\n"', ',', ':', '{', '}', '[', ']', '// c\n', '/* a\r\n b */', '/* c */', 'true', 'foo', '"open', '/* open'];

	function eachText(run: (random: Random, text: string) => void): void {
		for (let seed = 1; seed <= rounds(5000); seed++) {
			const random = new Random(seed * 7919);
			run(random, random.list(14, () => random.pick(PIECES)).join(''));
		}
	}

	interface Token { kind: SyntaxKind; offset: number; end: number; line: number; character: number }

	function next(scanner: ReturnType<typeof createScanner>): Token {
		const kind = scanner.scan();
		const offset = scanner.getTokenOffset();
		return { kind, offset, end: offset + scanner.getTokenLength(), line: scanner.getTokenStartLine(), character: scanner.getTokenStartCharacter() };
	}

	function tokens(text: string): Token[] {
		const scanner = createScanner(text);
		const all = [next(scanner)];
		while (all[all.length - 1].kind !== SyntaxKind.EOF) {
			all.push(next(scanner));
		}
		return all;
	}

	test('the tokens cover the whole text, one after the other, and nothing more', () => {
		eachText((_, text) => {
			let end = 0;
			for (const token of tokens(text)) {
				assert.strictEqual(token.offset, end, JSON.stringify(text));
				end = token.end;
			}
			assert.strictEqual(end, text.length, JSON.stringify(text));
		});
	});

	test('the line and the character are those that one counts in the text', () => {
		eachText((_, text) => {
			for (const { offset, line, character } of tokens(text)) {
				const before = text.substring(0, offset).split(/\r\n|\r|\n/);
				assert.deepStrictEqual([line, character], [before.length - 1, before[before.length - 1].length], `${JSON.stringify(text)} at ${offset}`);
			}
		});
	});

	test('after setPosition, the tokens are the same as reading from the start', () => {
		eachText((random, text) => {
			const all = tokens(text);
			const scanner = createScanner(text);
			for (let i = 0; i < 4; i++) {
				const from = random.below(all.length);
				scanner.setPosition(all[from].offset);
				const some = all.slice(from, from + 3);
				assert.deepStrictEqual(some.map(() => next(scanner)), some, `${JSON.stringify(text)} from ${all[from].offset}`);
			}
		});
	});
});

suite('parser, on random texts', () => {

	const KEYS = ['a', 'b', 'c', '', '0'];

	function json(random: Random, depth = 0): string {
		const space = random.pick(['', ' ', '\n', '/* x */', '// y\n']);
		if (depth > 3 || (depth > 0 && random.once(3))) {
			return space + random.pick(['1', '"s"', 'null', '{}', '[]', '{ }']);
		}
		const items = random.list(3, () => json(random, depth + 1));
		return space + (random.once(2) ? `[${items.join(',')}]` : `{${items.map((item, i) => `"${KEYS[i]}":${item}`).join(',')}}`);
	}

	function eachText(run: (random: Random, text: string) => void): void {
		for (let seed = 1; seed <= rounds(3000); seed++) {
			const random = new Random(seed * 104729);
			run(random, json(random));
		}
	}

	test('getNodePath leads back to the node, also from a property and from its key', () => {
		eachText((_, text) => {
			const root = parseTree(text)!;
			const check = (node: Node) => {
				const value = node.type === 'property' ? node.children![1] : node.parent && node.parent.type === 'property' ? node.parent.children![1] : node;
				assert.strictEqual(findNodeAtLocation(root, getNodePath(node)), value, `${text}\n${JSON.stringify(getNodePath(node))}`);
				(node.children || []).forEach(check);
			};
			check(root);
		});
	});

	test('matches agrees with a regular expression', () => {
		// As always in jsonc-parser, the pattern is for the start of the path: ['a'] also matches ['a', 'b'].
		const names: Segment[] = ['a', 'b', 0, 1];
		for (let seed = 1; seed <= rounds(20000); seed++) {
			const random = new Random(seed * 15485863);
			const path = random.list(5, () => random.pick(names));
			const pattern = random.list(5, () => random.pick([...names, '*', '**', '**']));
			// a text with a value in that place, to ask for the location
			const text = path.reduceRight<string>((inner, s) => typeof s === 'number' ? `[${'0,'.repeat(s)}${inner}]` : `{"${s}":${inner}}`, '7');
			const location = getLocation(text, text.indexOf('7'));
			assert.deepStrictEqual(location.path, path, text);
			const expression = new RegExp('^' + pattern.map(s => s === '**' ? '(?:/[^/]+)*' : s === '*' ? '/[^/]+' : `/${typeof s}${s}`).join('') + '(?:/|$)');
			const expected = expression.test(path.map(s => `/${typeof s}${s}`).join(''));
			assert.strictEqual(location.matches(pattern), expected, `${JSON.stringify(pattern)} on ${JSON.stringify(path)}`);
		}
	});

	test('visit: skipping an object or array hides what is inside, and nothing else', () => {
		const names = ['onObjectBegin', 'onObjectEnd', 'onArrayBegin', 'onArrayEnd', 'onObjectProperty', 'onLiteralValue', 'onSeparator', 'onComment'] as const;
		eachText((random, text) => {
			const root = parseTree(text)!;
			const containers: Node[] = [];
			const collect = (node: Node) => {
				if (node.type === 'object' || node.type === 'array') {
					containers.push(node);
				}
				(node.children || []).forEach(collect);
			};
			collect(root);
			if (containers.length === 0) {
				return;
			}
			const skipped = random.pick(containers);
			const handlers = names.filter(name => name === (skipped.type === 'object' ? 'onObjectBegin' : 'onArrayBegin') || !random.once(3));
			const run = (skip: boolean) => {
				const events: [string, number][] = [];
				const visitor: Record<string, (...args: any[]) => unknown> = {};
				for (const name of handlers) {
					visitor[name] = (...args) => {
						const offset = name === 'onObjectProperty' || name === 'onLiteralValue' || name === 'onSeparator' ? args[1] : args[0];
						events.push([name, offset]);
						return skip && name.endsWith('Begin') && offset === skipped.offset ? false : undefined;
					};
				}
				visit(text, visitor as JSONVisitor);
				return events;
			};
			const isInside = (offset: number) => offset > skipped.offset && offset < skipped.offset + skipped.length - 1;
			assert.deepStrictEqual(run(true), run(false).filter(([, offset]) => !isInside(offset)), `${text}\nskipped at ${skipped.offset}, with ${handlers}`);
		});
	});

	test('isAtPropertyKey is true only where a key can be', () => {
		eachText((random, text) => {
			const root = parseTree(text)!;
			const offset = random.below(text.length);
			// the innermost object or array around the offset
			let node: Node | undefined = root;
			let around: Node | undefined;
			while (node) {
				const inside: boolean = offset > node.offset && offset < node.offset + node.length;
				around = inside && (node.type === 'object' || node.type === 'array') ? node : around;
				node = inside ? node.children && node.children.find(child => offset > child.offset && offset < child.offset + child.length) : undefined;
			}
			const path: JSONPath = around ? getNodePath(around) : [];
			if (getLocation(text, offset).isAtPropertyKey) {
				assert.strictEqual(around && around.type, 'object', `${text}\nat ${offset}, in ${JSON.stringify(path)}`);
			}
		});
	});
});
