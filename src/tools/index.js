// The tools whose commands can be checked. To support another one, add a file
// here that exports two functions:
//
//   parse(text)                      finds the commands in one shell command, and returns
//                                    a list of { name, ... }
//   check(command, folder, project)  returns a message if the command does not exist,
//                                    or null if it exists or if there is any doubt
//
// A command also carries `cds`, the `cd` commands that come before it, and `text`, the
// whole document.
import * as file from './file.js';
import * as make from './make.js';
import * as node from './node.js';

export const tools = { make, node, file };
