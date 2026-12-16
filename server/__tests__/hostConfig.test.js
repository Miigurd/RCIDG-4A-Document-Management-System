const fs = require('node:fs');
const { loadHostConfig } = require('../lib/hostConfig');
const { controlNumberPrefix } = require('../lib/officePolicy');

test.each([
  [null, 'RCIDG4A'],
  ['hq', 'RCIDG4A'],
  ['cavite', 'PCIDTCAV'],
  ['laguna', 'PCIDTLAG'],
  ['batangas', 'PCIDTBATS'],
  ['rizal', 'PCIDTRZL'],
  ['quezon', 'PCIDTQZN'],
])('control number prefix for office %s is %s', (officeId, prefix) => {
  expect(controlNumberPrefix(officeId)).toBe(prefix);
});

test.each(['restore', 'upgrade'])('%s refuses a missing database before SQLite creates it', async mode => {
  process.env.DMS_DATA_MODE = mode;
  try {
    await jest.isolateModulesAsync(async () => {
      const { initDb } = require('../lib/db');
      await expect(initDb()).rejects.toThrow(/existing SQLite database/);
      expect(fs.existsSync(process.env.SQLITE_PATH)).toBe(false);
    });
  } finally {
    delete process.env.DMS_DATA_MODE;
  }
});

test.each([
  ['hq', 'RCIDG 4A'],
  ['cavite', 'PCIDT - CAVITE'],
  ['laguna', 'PCIDT - LAGUNA'],
  ['batangas', 'PCIDT - BATANGAS'],
  ['rizal', 'PCIDT - RIZAL'],
  ['quezon', 'PCIDT - QUEZON'],
])('public profile for %s exposes only branding and resolved flags', (officeId, displayName) => {
  process.env.DMS_OFFICE_ID = officeId;
  try {
    expect(loadHostConfig().office).toEqual({
      officeId, displayName, features: { regionalLetterhead: officeId === 'hq', excelExport: true, assistant: false },
    });
    process.env.DMS_OFFICE_ID = 'unknown';
    expect(loadHostConfig).toThrow(/DMS_OFFICE_ID/);
  } finally {
    delete process.env.DMS_OFFICE_ID;
  }
});

test('an unconfigured development host gets no HQ features', () => {
  expect(loadHostConfig().office).toMatchObject({
    displayName: 'DMS', features: { regionalLetterhead: false },
  });
});

test('the server ignores client attempts to change the office or enable a feature', async () => {
  const { officeProfile, requireOfficeFeature } = require('../lib/officePolicy');
  const request = require('supertest');
  const app = require('express')();
  const profile = officeProfile('laguna');
  for (const feature of ['regionalLetterhead', 'unknown', 'excelExport']) {
    app.post('/' + feature, requireOfficeFeature(profile, feature), (req, res) => res.sendStatus(204));
  }
  await request(app).post('/regionalLetterhead?officeId=hq').send({ regionalLetterhead: true }).expect(403);
  await request(app).post('/unknown').expect(403);
  await request(app).post('/excelExport').expect(204);
});
