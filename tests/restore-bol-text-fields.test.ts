import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { blankBol } from '../src/shared/types';
import { validateBolDocumentRecord } from '../src/shared/validation';

// bay-restore-bol-text-fields: the restore gate for bol_documents
// mapped each row to a partial document with String(row.xxx ?? '')
// for the fields it maps, so a NUMBER was converted to text before
// validateBol ever saw it and passed (a ship_from of 42 validated as
// '42'); the document's other TEXT columns (job_number,
// truck_trailer, bill_to, requested_delivery, delivery_notes,
// found_by, checked_by, loaded_by, driver_signature) were mapped by
// nobody and covered only by the column whitelist, the restore
// insert binding their values verbatim. Probe measured against the
// real Store: a real BOL (bol_number 'BOL-00091', job_number
// 'JOB-77', ship_from 'Warehouse A', truck_trailer 'TRK-9', bill_to
// 'Acme Billing', delivery_notes 'dock door 4', found_by 'fred',
// checked_by 'carol', loaded_by 'larry', receiver_name 'Rita',
// driver_signature 'rita-sig') whose dump was mutated to bol_number
// 12345, ship_from 42, job_number 77, truck_trailer 9, bill_to 4242,
// delivery_notes 7.5, found_by 11, checked_by 12, loaded_by 13,
// receiver_name 55, driver_signature 99 restored WITHOUT rejection
// and read back as bolNumber '12345.0', shipFrom '42.0', jobNumber
// '77.0', truckTrailer '9.0', billTo '4242.0', deliveryNotes '7.5',
// foundBy '11.0', checkedBy '12.0', loadedBy '13.0', receiverName
// '55.0', driverSignature '99.0' — SQLite TEXT affinity converts a
// number bound as REAL to its decimal form, so a crafted or corrupt
// backup silently degrades even the BOL number itself. Boundary: an
// absent or null text field is valid for this gate (the restore
// insert binds only present columns, so it falls to the schema
// default ''); the template and the integer customer/project ids
// are already covered by validateBol in the same loop, and
// created_at / updated_at are house timestamps and stay out.
describe('validateBolDocumentRecord (bay-restore-bol-text-fields)', () => {
  const base = {
    bol_number: 'BOL-00091', date: '2026-12-01', job_number: 'JOB-77',
    ship_from: 'Warehouse A', delivery_address: '1 Main St', request_by: 'Jane',
    truck_trailer: 'TRK-9', bill_to: 'Acme Billing', requested_delivery: '2026-12-20',
    delivery_notes: 'dock door 4', found_by: 'fred', checked_by: 'carol',
    loaded_by: 'larry', receiver_name: 'Rita', receiver_date: '2026-12-21',
    driver_signature: 'rita-sig',
  };

  it('a BOL document row with text fields is valid', () => {
    expect(validateBolDocumentRecord(base)).toEqual([]);
  });

  it('absent text fields are valid (schema defaults / validateBol required checks apply)', () => {
    expect(validateBolDocumentRecord({})).toEqual([]);
  });

  it('null text fields are valid for this gate', () => {
    expect(validateBolDocumentRecord({
      bol_number: null, date: null, job_number: null, ship_from: null,
      delivery_address: null, request_by: null, truck_trailer: null, bill_to: null,
      requested_delivery: null, delivery_notes: null, found_by: null, checked_by: null,
      loaded_by: null, receiver_name: null, receiver_date: null, driver_signature: null,
    })).toEqual([]);
  });

  it('a numeric bol_number is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, bol_number: 12345 })).toEqual(['BOL number must be text.']);
  });

  it('a numeric date is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, date: 20261201 })).toEqual(['BOL date must be text.']);
  });

  it('a numeric job_number is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, job_number: 77 })).toEqual(['BOL job number must be text.']);
  });

  it('a numeric ship_from is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, ship_from: 42 })).toEqual(['BOL ship from must be text.']);
  });

  it('a numeric delivery_address is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, delivery_address: 5 })).toEqual(['BOL delivery address must be text.']);
  });

  it('a numeric request_by is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, request_by: 6 })).toEqual(['BOL request by must be text.']);
  });

  it('a numeric truck_trailer is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, truck_trailer: 9 })).toEqual(['BOL truck/trailer must be text.']);
  });

  it('a numeric bill_to is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, bill_to: 4242 })).toEqual(['BOL bill to must be text.']);
  });

  it('a numeric requested_delivery is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, requested_delivery: 20261220 })).toEqual(['BOL requested delivery must be text.']);
  });

  it('a numeric delivery_notes is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, delivery_notes: 7.5 })).toEqual(['BOL delivery notes must be text.']);
  });

  it('a numeric found_by is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, found_by: 11 })).toEqual(['BOL found by must be text.']);
  });

  it('a numeric checked_by is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, checked_by: 12 })).toEqual(['BOL checked by must be text.']);
  });

  it('a numeric loaded_by is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, loaded_by: 13 })).toEqual(['BOL loaded by must be text.']);
  });

  it('a numeric receiver_name is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, receiver_name: 55 })).toEqual(['BOL receiver name must be text.']);
  });

  it('a numeric receiver_date is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, receiver_date: 20261221 })).toEqual(['BOL receiver date must be text.']);
  });

  it('a numeric driver_signature is rejected', () => {
    expect(validateBolDocumentRecord({ ...base, driver_signature: 99 })).toEqual(['BOL driver signature must be text.']);
  });

  it('all sixteen non-text fields accumulate in order', () => {
    expect(validateBolDocumentRecord({
      bol_number: 1, date: 2, job_number: 3, ship_from: 4, delivery_address: 5,
      request_by: 6, truck_trailer: 7, bill_to: 8, requested_delivery: 9,
      delivery_notes: 10, found_by: 11, checked_by: 12, loaded_by: 13,
      receiver_name: 14, receiver_date: 15, driver_signature: 16,
    })).toEqual([
      'BOL number must be text.',
      'BOL date must be text.',
      'BOL job number must be text.',
      'BOL ship from must be text.',
      'BOL delivery address must be text.',
      'BOL request by must be text.',
      'BOL truck/trailer must be text.',
      'BOL bill to must be text.',
      'BOL requested delivery must be text.',
      'BOL delivery notes must be text.',
      'BOL found by must be text.',
      'BOL checked by must be text.',
      'BOL loaded by must be text.',
      'BOL receiver name must be text.',
      'BOL receiver date must be text.',
      'BOL driver signature must be text.',
    ]);
  });
});

describe('restoreAll BOL document text gate (bay-restore-bol-text-fields)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', date: '2026-12-01',
      jobNumber: 'JOB-77', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      truckTrailer: 'TRK-9', billTo: 'Acme Billing',
      requestedDelivery: '2026-12-20', deliveryNotes: 'dock door 4',
      foundBy: 'fred', checkedBy: 'carol', loadedBy: 'larry',
      receiverName: 'Rita', receiverDate: '2026-12-21', driverSignature: 'rita-sig',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  function mutatedDump(field: string, value: unknown): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const docs = dump.bol_documents as Record<string, unknown>[];
    docs[0] = { ...docs[0], [field]: value };
    return dump;
  }

  it('restore rejects a numeric bol_number and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-OWN', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 1, modelDescription: 'Y', rrNumber: '2', weight: '3' }],
    });
    expect(() => dst.restoreAll(mutatedDump('bol_number', 12345))).toThrow(/invalid BOL in backup: BOL number must be text\./);
    const back = dst.listBols();
    expect(back.length).toBe(1);
    expect(back[0].bolNumber).toBe('BOL-OWN');
    expect(dst.getBolByNumber('BOL-00091')).toBeNull();
  });

  it('restore rejects a numeric job_number and a numeric driver_signature with their own messages', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(mutatedDump('job_number', 77))).toThrow(/BOL job number must be text\./);
    expect(() => dst.restoreAll(mutatedDump('driver_signature', 99))).toThrow(/BOL driver signature must be text\./);
    expect(dst.listBols()).toEqual([]);
  });

  it('a house dump with a text BOL document still restores', () => {
    const src = seededStore();
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const back = dst.getBolByNumber('BOL-00091');
    expect(back).not.toBeNull();
    expect(back!.bolNumber).toBe('BOL-00091');
    expect(back!.jobNumber).toBe('JOB-77');
    expect(back!.shipFrom).toBe('Warehouse A');
    expect(back!.deliveryAddress).toBe('1 Main St');
    expect(back!.requestBy).toBe('Jane');
    expect(back!.truckTrailer).toBe('TRK-9');
    expect(back!.billTo).toBe('Acme Billing');
    expect(back!.requestedDelivery).toBe('2026-12-20');
    expect(back!.deliveryNotes).toBe('dock door 4');
    expect(back!.foundBy).toBe('fred');
    expect(back!.checkedBy).toBe('carol');
    expect(back!.loadedBy).toBe('larry');
    expect(back!.receiverName).toBe('Rita');
    expect(back!.receiverDate).toBe('2026-12-21');
    expect(back!.driverSignature).toBe('rita-sig');
  });
});
