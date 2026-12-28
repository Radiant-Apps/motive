/*! This distribution includes elkjs 0.12.2 (Copyright (c) 2017 Kiel University and others), licensed under EPL-2.0. Source: https://github.com/kieler/elkjs/tree/0.12.2. See THIRD_PARTY_NOTICES.txt and licenses/EPL-2.0.txt. */

// The generated dispatcher installs itself on self. This side-effect entry
// uses no globals of its own. An active `/// <reference lib="webworker" />`
// would merge conflicting worker and window declarations in the DOM build.
import "elkjs/lib/elk-worker.min.js"
