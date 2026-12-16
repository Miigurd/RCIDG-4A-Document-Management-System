const groups = [
  ['referredTo', 'dateReferred'],
  ['actionTaken', 'concernedUnits', 'dateSent'],
];

const filled = value => Boolean(value?.trim());

function requiredFields(form) {
  const isDrafted = form.actionTaken?.trim().toUpperCase() === 'DRAFTED';
  const fields = groups.filter(group => group.some(key => filled(form[key]))).flat()
    .filter(key => !isDrafted || (key !== 'dateSent' && key !== 'concernedUnits'));
  for (const key of ['actionTaken', 'concernedUnits']) {
    if (form[key] === 'User Input') fields.push(key + 'Custom');
  }
  return fields;
}

export function dispositionErrors(form) {
  return Object.fromEntries(requiredFields(form)
    .filter(key => !filled(form[key]))
    .map(key => [key, 'Required']));
}

export function dispositionInputs(form, errors) {
  const required = requiredFields(form);
  return key => {
    const active = required.includes(key);
    const missing = active && !filled(form[key]);
    const invalid = Boolean(errors[key]) && (missing || errors[key] !== 'Required');
    return {
      'aria-required': active,
      'data-needed': missing || undefined,
      'aria-invalid': invalid,
      className: invalid ? 'input--error' : '',
    };
  };
}
