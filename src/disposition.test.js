import { dispositionErrors, dispositionInputs } from './disposition';

test('Date Sent and Concerned Units are optional for Drafted', () => {
  const form = { actionTaken: 'DRAFTED', dateSent: '', concernedUnits: '' };
  expect(dispositionErrors(form)).toEqual({});
  for (const field of ['dateSent', 'concernedUnits']) {
    expect(dispositionInputs(form, { [field]: 'Required' })(field)).toMatchObject({
      'aria-required': false, 'data-needed': undefined, 'aria-invalid': false,
    });
  }
});

test('each disposition group is independently optional or complete in every combination', () => {
  const fields = ['referredTo', 'dateReferred', 'actionTaken', 'dateSent', 'concernedUnits'];
  const values = ['PCIDT - CAV', 'Today', 'FILED', '2026-02-19', 'IND'];
  for (let mask = 0; mask < 32; mask++) {
    const form = Object.fromEntries(fields.map((key, i) => [key, mask & (1 << i) ? values[i] : '']));
    const missing = Object.keys(dispositionErrors(form));
    const referral = mask & 3;
    const action = mask & 28;
    expect(missing.length === 0).toBe(
      (referral === 0 || referral === 3) && (action === 0 || action === 28)
    );
    for (const key of missing) expect(form[key]).toBe('');
  }
});

test('custom actions and units require text only while selected', () => {
  const form = {
    actionTaken: 'User Input', actionTakenCustom: '  ',
    concernedUnits: 'User Input', concernedUnitsCustom: ' ',
    dateSent: 'Today',
  };
  expect(Object.keys(dispositionErrors(form))).toEqual(['actionTakenCustom', 'concernedUnitsCustom']);
  form.actionTakenCustom = 'Delivered';
  form.concernedUnitsCustom = 'Office';
  expect(dispositionErrors(form)).toEqual({});
  expect(dispositionErrors({ ...form, actionTaken: '', concernedUnits: '', dateSent: ' ' })).toEqual({});
});
