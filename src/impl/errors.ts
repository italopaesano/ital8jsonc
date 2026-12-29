/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { EditErrorCode, JsoncEditError, Segment } from '../main.js';

/** An error with a code, for the programs: the message is for the people, and can change. */
export function editError(code: EditErrorCode, message: string): JsoncEditError {
	const Type = code === 'IndexOutOfRange' ? RangeError : code.startsWith('Invalid') ? TypeError : Error;
	return Object.assign(new Type(message), { code });
}

export function show(path: readonly Segment[]): string {
	return path.length === 0 ? 'The root' : JSON.stringify(path);
}
