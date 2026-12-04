import { describe, expect, it } from 'vitest';
import { parseCsvItems, parseCsvLine } from '../src/shared/csvImport';

describe('parseCsvLine', () => {
  it('splits a plain unquoted line', () => {
    expect(parseCsvLine('2,Hook block,RR-9,150 lb')).toEqual(['2', 'Hook block', 'RR-9', '150 lb']);
  });
  it('keeps a comma inside a quoted field as data', () => {
    expect(parseCsvLine('2,"Hook block, large",RR-9,150 lb')).toEqual(['2', 'Hook block, large', 'RR-9', '150 lb']);
  });
  it('unescapes double double-quotes inside a quoted field', () => {
    expect(parseCsvLine('1,"Chain ""heavy duty""",RR-1,10')).toEqual(['1', 'Chain "heavy duty"', 'RR-1', '10']);
  });
  it('trims spaces around unquoted fields', () => {
    expect(parseCsvLine('2, Hook block, RR-9, 150 lb')).toEqual(['2', 'Hook block', 'RR-9', '150 lb']);
  });
});

describe('parseCsvItems', () => {
  it('parses plain rows under a header (legacy shape unchanged)', () => {
    const items = parseCsvItems('quantity,model/description,rr #,weight\n2,Hook block,9912,150 lb\n3,Chain,9913,10');
    expect(items).toEqual([
      { quantity: 2, modelDescription: 'Hook block', rrNumber: '9912', weight: '150 lb' },
      { quantity: 3, modelDescription: 'Chain', rrNumber: '9913', weight: '10' },
    ]);
  });
  it('a quoted description with a comma keeps RR and weight in their own columns', () => {
    // The old replace-commas path returned description '"Hook block',
    // rrNumber 'large"' and weight 'RR-9' for this exact line.
    const items = parseCsvItems('2,"Hook block, large",RR-9,150 lb');
    expect(items).toEqual([{ quantity: 2, modelDescription: 'Hook block, large', rrNumber: 'RR-9', weight: '150 lb' }]);
  });
  it('keeps a stored-style RR value (RR-77881) intact instead of stripping it to -77881', () => {
    const items = parseCsvItems('1,Hook block,RR-77881,10');
    expect(items[0].rrNumber).toBe('RR-77881');
  });
  it('strips only the label forms RR# / RR<space> from the RR column', () => {
    expect(parseCsvItems('1,Hook,RR# 9912,10')[0].rrNumber).toBe('9912');
    expect(parseCsvItems('1,Hook,RR 9912,10')[0].rrNumber).toBe('9912');
  });
  it('handles a BOM and a quoted header row (Excel export)', () => {
    const items = parseCsvItems('\uFEFF"Quantity","Model/Description","RR #","Weight"\n2,"Hook block",9912,"150 lb"');
    expect(items).toEqual([{ quantity: 2, modelDescription: 'Hook block', rrNumber: '9912', weight: '150 lb' }]);
  });
  it('unescapes quotes in a quoted description', () => {
    const items = parseCsvItems('1,"Chain ""heavy duty""",RR-1,10');
    expect(items).toEqual([{ quantity: 1, modelDescription: 'Chain "heavy duty"', rrNumber: 'RR-1', weight: '10' }]);
  });
  it('a quoted description with an embedded newline keeps RR and weight in their own columns', () => {
    // Splitting the file by raw newlines first returned description
    // 'Hook block,' with empty RR and weight for this exact input.
    const items = parseCsvItems('2,"Hook block,\nlarge",RR-9,150 lb');
    expect(items).toEqual([
      { quantity: 2, modelDescription: 'Hook block,\nlarge', rrNumber: 'RR-9', weight: '150 lb' },
    ]);
  });
  it('rows after a multiline quoted field still parse; CRLF inside quotes stays one field', () => {
    const items = parseCsvItems('quantity,model/description,rr #,weight\r\n1,"Chain\r\nheavy",RR-1,10\r\n3,Shackle,RR-2,20');
    expect(items).toEqual([
      { quantity: 1, modelDescription: 'Chain\r\nheavy', rrNumber: 'RR-1', weight: '10' },
      { quantity: 3, modelDescription: 'Shackle', rrNumber: 'RR-2', weight: '20' },
    ]);
  });
  it('an escaped quote before the newline does not end the quoted field early', () => {
    const items = parseCsvItems('1,"Chain ""HD""\nlink",RR-7,5');
    expect(items).toEqual([
      { quantity: 1, modelDescription: 'Chain "HD"\nlink', rrNumber: 'RR-7', weight: '5' },
    ]);
  });
  it('skips blank, garbage and non-positive-quantity lines; a 3-field row gets an empty weight', () => {
    const items = parseCsvItems('\nnot a row\n0,Zero qty,1,1\n-2,Negative,1,1\n2,,1,1\n4,Only three,RR-5\n');
    expect(items).toEqual([{ quantity: 4, modelDescription: 'Only three', rrNumber: 'RR-5', weight: '' }]);
  });
});
