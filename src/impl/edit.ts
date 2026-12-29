/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Edit, ParseError, Node, JSONPath, Segment, ModificationOptions, SyntaxKind } from '../main.js';
import { format, isEOL } from './format.js';
import { Lines, readBox, readStyle, writeBox } from './layout.js';
import { parseTree, findNodeAtLocation } from './parser.js';
import { addSlots, Item, newSlot, Place, removeSlot } from './pieces.js';
import { createScanner } from './scanner.js';

export function removeProperty(text: string, path: JSONPath, options: ModificationOptions): Edit[] {
	return setProperty(text, path, void 0, options);
}

export function setProperty(text: string, originalPath: JSONPath, value: any, options: ModificationOptions): Edit[] {
	const path = originalPath.slice();
	const errors: ParseError[] = [];
	const root = parseTree(text, errors, { allowTrailingComma: true, allowUnquotedKeys: true });
	let parent: Node | undefined = void 0;

	let lastSegment: Segment | undefined = void 0;
	while (path.length > 0) {
		lastSegment = path.pop();
		parent = findNodeAtLocation(root, path);
		if (parent === void 0 && value !== void 0) {
			if (typeof lastSegment === 'string') {
				value = { [lastSegment]: value };
			} else {
				value = [value];
			}
		} else {
			break;
		}
	}

	if (root && parent && Array.isArray(parent.children) && isSound(text, parent, errors)) {
		const newText = changeChildren(text, root, parent, lastSegment!, value, options);
		if (newText !== undefined) {
			return withFormatting(text, difference(text, newText), options, true);
		}
	}
	// What follows is for values that are only replaced, and for texts that are broken right where the change goes.

	if (!parent) {
		// empty document
		if (value === void 0) { // delete
			return []; // property does not exist, nothing to do
		}
		return withFormatting(text, { offset: root ? root.offset : 0, length: root ? root.length : 0, content: JSON.stringify(value) }, options);
	} else if (parent.type === 'object' && typeof lastSegment === 'string' && Array.isArray(parent.children)) {
		// a key without its value, before the bracket, is as long as if the bracket was part of it
		const contentEnd = endOfContent(text, parent);
		const endOf = (property: Node) => Math.min(property.offset + property.length, contentEnd);
		const existing = findNodeAtLocation(parent, [lastSegment]);
		if (existing !== void 0) {
			if (value === void 0) { // delete
				if (!existing.parent) {
					throw new Error('Malformed AST');
				}
				const propertyIndex = parent.children.indexOf(existing.parent);
				let removeBegin: number;
				let removeEnd = endOf(existing.parent);
				if (propertyIndex > 0) {
					// remove the comma of the previous node
					removeBegin = endOf(parent.children[propertyIndex - 1]);
				} else {
					removeBegin = parent.offset + 1;
					if (parent.children.length > 1) {
						// remove the comma of the next node
						let next = parent.children[1];
						removeEnd = next.offset;
					}
				}
				return withFormatting(text, { offset: removeBegin, length: removeEnd - removeBegin, content: '' }, options);
			} else {
				// set value of existing property
				return withFormatting(text, { offset: existing.offset, length: existing.length, content: JSON.stringify(value) }, options);
			}
		} else {
			if (value === void 0) { // delete
				return []; // property does not exist, nothing to do
			}
			const newProperty = `${JSON.stringify(lastSegment)}: ${JSON.stringify(value)}`;
			const index = options.getInsertionIndex ? options.getInsertionIndex(parent.children.map(p => p.children![0].value)) : parent.children.length;
			let edit: Edit;
			if (index > 0) {
				edit = { offset: endOf(parent.children[index - 1]), length: 0, content: ',' + newProperty };
			} else if (parent.children.length === 0) {
				edit = { offset: parent.offset + 1, length: 0, content: newProperty };
			} else {
				edit = { offset: parent.offset + 1, length: 0, content: newProperty + ',' };
			}
			return withFormatting(text, edit, options);
		}
	} else if (parent.type === 'array' && typeof lastSegment === 'number' && Array.isArray(parent.children)) {
		const insertIndex = lastSegment;
		if (insertIndex === -1 && value !== void 0) {
			// Insert
			const newProperty = `${JSON.stringify(value)}`;
			let edit: Edit;
			if (parent.children.length === 0) {
				edit = { offset: parent.offset + 1, length: 0, content: newProperty };
			} else {
				const previous = parent.children[parent.children.length - 1];
				edit = { offset: previous.offset + previous.length, length: 0, content: ',' + newProperty };
			}
			return withFormatting(text, edit, options);
		} else if (value === void 0 && insertIndex >= 0 && insertIndex < parent.children.length) {
			// Removal
			const removalIndex = lastSegment;
			const toRemove = parent.children[removalIndex];
			let edit: Edit;
			if (parent.children.length === 1) {
				// only item
				edit = { offset: parent.offset + 1, length: endOfContent(text, parent) - parent.offset - 1, content: '' };
			} else if (parent.children.length - 1 === removalIndex) {
				// last item
				let previous = parent.children[removalIndex - 1];
				let offset = previous.offset + previous.length;
				edit = { offset, length: endOfContent(text, parent) - offset, content: '' };
			} else {
				edit = { offset: toRemove.offset, length: parent.children[removalIndex + 1].offset - toRemove.offset, content: '' };
			}
			return withFormatting(text, edit, options);
		} else if (value !== void 0) {
			let edit: Edit;
			const newProperty = `${JSON.stringify(value)}`;

			if (!options.isArrayInsertion && parent.children.length > lastSegment) {
				const toModify = parent.children[lastSegment];

				edit = { offset: toModify.offset, length: toModify.length, content: newProperty };
			} else if (parent.children.length === 0 || lastSegment === 0) {
				edit = { offset: parent.offset + 1, length: 0, content: parent.children.length === 0 ? newProperty : newProperty + ',' };
			} else {
				const index = lastSegment > parent.children.length ? parent.children.length : lastSegment;
				const previous = parent.children[index - 1];
				edit = { offset: previous.offset + previous.length, length: 0, content: ',' + newProperty };
			}

			return withFormatting(text, edit, options);
		} else {
			throw new Error(`Can not ${value === void 0 ? 'remove' : (options.isArrayInsertion ? 'insert' : 'modify')} Array index ${insertIndex} as length is not sufficient`);
		}
	} else {
		throw new Error(`Can not add ${typeof lastSegment === 'number' ? 'index' : 'property'} to parent of type ${parent.type}`);
	}
}

/**
 * Whether the text between the children is right. Inside of them there can be any error, but not at their very start:
 * a missing comma is reported there.
 */
function isSound(text: string, parent: Node, errors: ParseError[]): boolean {
	const children = parent.children!;
	if (children.some(child => child.type === 'property' && child.children!.length < 2)) {
		return false; // a key without its value: it is not known where it ends
	}
	if (!isClosed(text, parent)) {
		return false;
	}
	let next = 0; // errors and children are both in the order of the text
	for (const { offset } of errors) {
		if (offset < parent.offset || offset >= parent.offset + parent.length) {
			continue;
		}
		while (next < children.length && children[next].offset + children[next].length <= offset) {
			next++;
		}
		if (next === children.length || offset <= children[next].offset) {
			return false;
		}
	}
	return true;
}

/** Whether it has its own bracket at the end. If it does not, what it seems to end with can be of the last child. */
function isClosed(text: string, parent: Node): boolean {
	let last: Node | undefined = parent.children![parent.children!.length - 1];
	if (last && last.type === 'property' && last.children!.length < 2) {
		last = last.children![0]; // a key without its value
	}
	const scanner = createScanner(text, true);
	scanner.setPosition(last ? last.offset + last.length : parent.offset + 1);
	let token = SyntaxKind.Unknown;
	while (scanner.getPosition() < parent.offset + parent.length) {
		token = scanner.scan();
	}
	return token === (parent.type === 'array' ? SyntaxKind.CloseBracketToken : SyntaxKind.CloseBraceToken);
}

/** Where the content of an object or an array ends: before its bracket, if it is there. */
function endOfContent(text: string, parent: Node): number {
	return parent.offset + parent.length - (isClosed(text, parent) ? 1 : 0);
}

/**
 * Adds or removes a property or an element, with the same rules about comments as `setValue` and `removeValue`.
 * Gives back `undefined` if there is nothing to add or remove.
 */
function changeChildren(text: string, root: Node, parent: Node, segment: Segment, value: any, options: ModificationOptions): string | undefined {
	const children = parent.children!;
	const count = children.length;
	const lines = new Lines(text);
	const box = () => readBox(text, parent, lines);
	const written = (changed: ReturnType<typeof box>) => text.substring(0, parent.offset) + writeBox(changed) + text.substring(parent.offset + parent.length);
	const remove = (index: number) => {
		const changed = box();
		removeSlot(changed, changed.slots[index], true);
		return written(changed);
	};
	const add = (index: number, side: Place['side'], key: string) => {
		const changed = box();
		const item: Item = { needsLines: false, build: () => newSlot(undefined, key, JSON.stringify(value)) };
		addSlots(changed, { slot: changed.slots[index], side }, [item], readStyle(text, root, lines));
		return written(changed);
	};

	if (parent.type === 'object' && typeof segment === 'string') {
		const existing = findNodeAtLocation(parent, [segment]);
		if (value === void 0) {
			return existing && existing.parent && remove(children.indexOf(existing.parent));
		}
		if (existing) {
			return undefined;
		}
		const index = options.getInsertionIndex ? options.getInsertionIndex(children.map(p => p.children![0].value)) : count;
		const key = `${JSON.stringify(segment)}: `;
		return index > 0 ? add(Math.min(index, count) - 1, 'after', key) : add(0, 'before', key);
	}
	if (parent.type === 'array' && typeof segment === 'number') {
		if (value === void 0) {
			return children[segment] && remove(segment);
		}
		if (segment >= 0 && segment < count && !options.isArrayInsertion) {
			return undefined;
		}
		return segment >= 0 && segment < count ? add(segment, 'before', '') : add(count - 1, 'after', '');
	}
	return undefined;
}

/** The smallest edit that turns a text into another. */
function difference(text: string, newText: string): Edit {
	let start = 0;
	while (start < text.length && text[start] === newText[start]) {
		start++;
	}
	let end = 0;
	while (end < text.length - start && end < newText.length - start && text[text.length - 1 - end] === newText[newText.length - 1 - end]) {
		end++;
	}
	return { offset: start, length: text.length - start - end, content: newText.substring(start, newText.length - end) };
}

function withFormatting(text: string, edit: Edit, options: ModificationOptions, wholeLines = false): Edit[] {
	if (!options.formattingOptions) {
		return [edit];
	}
	// apply the edit
	let newText = applyEdit(text, edit);

	// format the new text
	let begin = edit.offset;
	let end = edit.offset + edit.content.length;
	if (wholeLines || edit.length === 0 || edit.content.length === 0) { // insert or remove
		while (begin > 0 && !isEOL(newText, begin - 1)) {
			begin--;
		}
		while (end < newText.length && !isEOL(newText, end)) {
			end++;
		}
	}

	const edits = format(newText, { offset: begin, length: end - begin }, { ...options.formattingOptions, keepLines: false });

	// apply the formatting edits and track the begin and end offsets of the changes
	newText = applyInOrder(newText, edits);
	for (let i = edits.length - 1; i >= 0; i--) {
		const edit = edits[i];
		begin = Math.min(begin, edit.offset);
		end = Math.max(end, edit.offset + edit.length);
		end += edit.content.length - edit.length;
	}
	// create a single edit with all changes
	const editLength = text.length - (newText.length - end) - begin;
	return [{ offset: begin, length: editLength, content: newText.substring(begin, end) }];
}

export function applyEdit(text: string, edit: Edit): string {
	return text.substring(0, edit.offset) + edit.content + text.substring(edit.offset + edit.length);
}

/** Applies edits that are in the order of the text, and do not overlap: all at once, or thousands would take minutes. */
export function applyInOrder(text: string, edits: Edit[]): string {
	const pieces: string[] = [];
	let end = 0;
	for (const edit of edits) {
		pieces.push(text.substring(end, edit.offset), edit.content);
		end = edit.offset + edit.length;
	}
	pieces.push(text.substring(end));
	return pieces.join('');
}

export function isWS(text: string, offset: number) {
	return '\r\n \t'.indexOf(text.charAt(offset)) !== -1;
}
