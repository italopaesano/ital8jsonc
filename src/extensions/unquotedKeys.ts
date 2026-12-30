/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Extension } from './index.js';

/** Keys without quotes, when they are JavaScript identifiers: `{ port: 8080 }`. */
export const unquotedKeys: Extension = {
	syntax: { allowUnquotedKeys: true }
};
