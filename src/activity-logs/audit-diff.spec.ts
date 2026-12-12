import { diffAuditFields } from './audit-diff.js';

describe('diffAuditFields', () => {
  it('keeps only the fields that changed', () => {
    const diff = diffAuditFields(
      { status: 'OPEN', priority: 'MEDIUM', title: 'Leak' },
      { status: 'IN_PROGRESS', priority: 'MEDIUM', title: 'Leak' },
    );

    expect(diff).toEqual({
      previousValues: { status: 'OPEN' },
      newValues: { status: 'IN_PROGRESS' },
      changedFields: ['status'],
    });
  });

  it('treats a first assignment as a change from null', () => {
    const diff = diffAuditFields(
      { assignedTechnicianId: null },
      { assignedTechnicianId: 'technician-1' },
    );

    expect(diff?.previousValues).toEqual({ assignedTechnicianId: null });
    expect(diff?.newValues).toEqual({ assignedTechnicianId: 'technician-1' });
  });

  it('returns null when nothing changed', () => {
    expect(
      diffAuditFields(
        { status: 'OPEN', buildingId: 'b1' },
        { status: 'OPEN', buildingId: 'b1' },
      ),
    ).toBeNull();
  });

  it('compares dates by instant, not identity', () => {
    expect(
      diffAuditFields(
        { deadline: new Date('2026-12-01T09:00:00.000Z') },
        { deadline: new Date('2026-12-01T09:00:00.000Z') },
      ),
    ).toBeNull();

    const diff = diffAuditFields(
      { deadline: new Date('2026-12-01T09:00:00.000Z') },
      { deadline: new Date('2026-12-02T09:00:00.000Z') },
    );

    expect(diff?.previousValues.deadline).toBe('2026-12-01T09:00:00.000Z');
    expect(diff?.newValues.deadline).toBe('2026-12-02T09:00:00.000Z');
  });

  it('only reports keys the caller tracks in the new values', () => {
    // A field dropped from the tracked projection is not reported as removed.
    expect(diffAuditFields({ status: 'OPEN', legacyColumn: 'x' }, { status: 'OPEN' })).toBeNull();

    const diff = diffAuditFields(
      { status: 'OPEN' },
      { status: 'OPEN', priority: 'HIGH' },
    );

    expect(diff?.changedFields).toEqual(['priority']);
    expect(diff?.previousValues).toEqual({ priority: null });
  });

});
