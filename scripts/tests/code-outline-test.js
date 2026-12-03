import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCodeOutline } from '../lib/code-outline.js';

test('code-outline: extracts Python classes, methods, fixtures, decorators, line ranges, and docstrings', () => {
  const py = [
    'import pytest',
    '',
    '@pytest.fixture(scope="session")',
    'def valid_order_symbol():',
    '    """Trả về mã chứng khoán hợp lệ từ Metabase."""',
    '    return "SHB"',
    '',
    'class OrderService:',
    '    """Dịch vụ đặt lệnh cơ sở."""',
    '    async def place_order(self, symbol: str, qty: int) -> dict:',
    '        return {"symbol": symbol, "qty": qty}',
    ''
  ].join('\n');

  const outline = extractCodeOutline('order_service.py', py);
  assert.equal(outline.length, 3);
  assert.equal(outline[0].kind, 'fixture');
  assert.equal(outline[0].name, 'valid_order_symbol');
  assert.equal(outline[0].lineStart, 4);
  assert.equal(outline[0].lineEnd, 6);
  assert.ok(outline[0].doc.includes('Metabase'));

  assert.equal(outline[1].kind, 'class');
  assert.equal(outline[1].name, 'OrderService');
  assert.equal(outline[2].kind, 'method');
  assert.equal(outline[2].name, 'place_order');
  assert.ok(outline[2].signature.includes('async def place_order'));
});

test('code-outline: extracts TypeScript/JS and Go symbols with line ranges', () => {
  const ts = [
    '// Kiểm tra bước giá HOSE',
    'export interface OrderInput {',
    '  symbol: string;',
    '}',
    'export async function validateTick(price: number): Promise<boolean> {',
    '  return price > 0;',
    '}'
  ].join('\n');

  const tsOut = extractCodeOutline('tick.ts', ts);
  assert.equal(tsOut.length, 2);
  assert.equal(tsOut[0].kind, 'interface');
  assert.equal(tsOut[0].name, 'OrderInput');
  assert.equal(tsOut[1].kind, 'function');
  assert.equal(tsOut[1].name, 'validateTick');
  assert.equal(tsOut[1].lineStart, 5);
  assert.equal(tsOut[1].lineEnd, 7);

  const go = [
    'package order',
    'type Matcher struct {',
    '  Book string',
    '}',
    'func (m *Matcher) Match(qty int) bool {',
    '  return qty > 0',
    '}'
  ].join('\n');

  const goOut = extractCodeOutline('matcher.go', go);
  assert.equal(goOut.length, 2);
  assert.equal(goOut[0].kind, 'struct');
  assert.equal(goOut[1].kind, 'method');
  assert.equal(goOut[1].name, 'Match');
});
