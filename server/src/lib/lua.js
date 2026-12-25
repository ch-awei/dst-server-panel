import luaparse from 'luaparse';

/**
 * 只解析「返回一个字面量表」的 Lua 文件（modoverrides.lua / modinfo.lua）。
 * 遇到函数、条件、变量引用等非字面量会抛错，由调用方降级处理。
 */
export function parseLuaTable(source) {
  const ast = luaparse.parse(source, { luaVersion: '5.1', comments: false, scope: false });
  const ret = ast.body.find((n) => n.type === 'ReturnStatement');
  if (!ret || !ret.arguments || !ret.arguments.length) throw new Error('no return table');
  const arg = ret.arguments[0];
  if (arg.type !== 'TableConstructorExpression' && arg.type !== 'TableExpression') {
    throw new Error('return is not a table');
  }
  return tableToJs(arg);
}

// luaparse 默认丢弃字符串值（encodingMode: none），这里从 raw 自行解码，兼容中文与转义
function decodeLuaString(raw) {
  if (typeof raw !== 'string') return '';
  const long = raw.match(/^\[(=*)\[([\s\S]*)\]\1\]$/);
  if (long) return long[2];
  if (raw.length < 2) return raw;
  const body = raw.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = body[++i];
    switch (next) {
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case 'a': out += '\x07'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'v': out += '\v'; break;
      case '\\': out += '\\'; break;
      case '"': out += '"'; break;
      case "'": out += "'"; break;
      case '\n': out += '\n'; break;
      case 'x': {
        const hex = body.slice(i + 1, i + 3);
        out += String.fromCharCode(parseInt(hex, 16) || 0);
        i += 2;
        break;
      }
      case 'z': {
        while (i + 1 < body.length && /\s/.test(body[i + 1])) i++;
        break;
      }
      default:
        if (/[0-9]/.test(next || '')) {
          let digits = next;
          while (digits.length < 3 && /[0-9]/.test(body[i + 1] || '')) digits += body[++i];
          out += String.fromCharCode(parseInt(digits, 10));
        } else {
          out += next || '';
        }
    }
  }
  return out;
}

function stringValue(node) {
  if (node.value !== null && node.value !== undefined) return node.value;
  return decodeLuaString(node.raw);
}

function literal(node) {
  switch (node.type) {
    case 'StringLiteral':
      return stringValue(node);
    case 'NumericLiteral':
      return node.value;
    case 'BooleanLiteral':
      return node.value;
    case 'NilLiteral':
      return null;
    case 'UnaryExpression':
      if (node.operator === '-' && node.argument.type === 'NumericLiteral') return -node.argument.value;
      throw new Error('unsupported unary');
    case 'TableConstructorExpression':
    case 'TableExpression':
      return tableToJs(node);
    default:
      throw new Error(`unsupported node ${node.type}`);
  }
}

function tableToJs(table) {
  const isArray = table.fields.every(
    (f) => f.type === 'TableValue' || (f.type === 'TableKey' && f.key.type === 'NumericLiteral'),
  );
  if (isArray && table.fields.length) {
    const arr = [];
    for (const f of table.fields) {
      if (f.type === 'TableValue') arr.push(literal(f.value));
      else arr[Number(f.key.value) - 1] = literal(f.value);
    }
    return arr;
  }
  const obj = {};
  for (const f of table.fields) {
    if (f.type === 'TableKeyString') obj[f.key.name] = literal(f.value);
    else if (f.type === 'TableKey') obj[String(literal(f.key))] = literal(f.value);
    else if (f.type === 'TableValue') obj[String(obj.length ?? 0)] = literal(f.value);
  }
  return obj;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in',
  'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
]);

function luaKey(key) {
  if (IDENT.test(key) && !RESERVED.has(key)) return key;
  return `["${String(key).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

function luaValue(value, indent) {
  const pad = '  '.repeat(indent);
  const padIn = '  '.repeat(indent + 1);
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
  if (typeof value === 'string') return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  if (Array.isArray(value)) {
    if (!value.length) return '{}';
    const parts = value.map((v) => `${padIn}${luaValue(v, indent + 1)},`);
    return `{\n${parts.join('\n')}\n${pad}}`;
  }
  const keys = Object.keys(value).sort();
  if (!keys.length) return '{}';
  const parts = keys.map((k) => `${padIn}${luaKey(k)} = ${luaValue(value[k], indent + 1)},`);
  return `{\n${parts.join('\n')}\n${pad}}`;
}

/** 稳定输出（key 排序），便于 diff。 */
export function serializeLuaTable(obj) {
  return `return ${luaValue(obj, 0)}\n`;
}

export function tryParseLuaTable(source) {
  try {
    return { ok: true, data: parseLuaTable(source) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * modinfo.lua 不是 return 表，而是一串全局赋值。
 * 这里只提取顶层 `key = 字面量`，函数/条件等一律跳过。
 */
export function parseLuaAssignments(source) {
  const ast = luaparse.parse(source, { luaVersion: '5.1', comments: false, scope: false });
  const out = {};
  for (const node of ast.body) {
    if (node.type !== 'AssignmentStatement') continue;
    for (let i = 0; i < node.variables.length; i++) {
      const target = node.variables[i];
      const value = node.init[i];
      if (target.type !== 'Identifier' || !value) continue;
      try {
        out[target.name] = literal(value);
      } catch {
        /* 非字面量，忽略 */
      }
    }
  }
  return out;
}

export function tryParseModinfo(source) {
  try {
    return { ok: true, data: parseLuaAssignments(source) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
