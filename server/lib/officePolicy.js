const offices = Object.freeze({
  hq: 'RCIDG 4A',
  cavite: 'PCIDT - CAVITE',
  laguna: 'PCIDT - LAGUNA',
  batangas: 'PCIDT - BATANGAS',
  rizal: 'PCIDT - RIZAL',
  quezon: 'PCIDT - QUEZON',
});

const controlNumberPrefixes = {
  hq: 'RCIDG4A',
  cavite: 'PCIDTCAV',
  laguna: 'PCIDTLAG',
  batangas: 'PCIDTBATS',
  rizal: 'PCIDTRZL',
  quezon: 'PCIDTQZN',
};

function controlNumberPrefix(officeId) {
  return controlNumberPrefixes[officeId ?? 'hq'];
}

// Use true for shared features and an explicit list for office-specific ones.
const rules = {
  regionalLetterhead: ['hq'],
  excelExport: true,
};

function officeProfile(officeId) {
  if (officeId !== null && !Object.hasOwn(offices, officeId)) {
    throw new Error('Set DMS_OFFICE_ID to one of ' + Object.keys(offices).join(', ') + '.');
  }
  const features = {};
  for (const [name, rule] of Object.entries(rules)) {
    features[name] = rule === true || (Array.isArray(rule) && rule.includes(officeId));
  }
  return { officeId, displayName: offices[officeId] || 'DMS', features };
}

function requireOfficeFeature(office, name) {
  return (req, res, next) => {
    if (office.features[name] !== true) {
      return res.status(403).json({ error: 'Feature unavailable for this office.' });
    }
    next();
  };
}

module.exports = { offices, officeProfile, requireOfficeFeature, controlNumberPrefix };
