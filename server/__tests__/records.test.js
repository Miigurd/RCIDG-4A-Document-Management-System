/**
 * Records API Tests
 * Tests CRUD operations for document records
 */

const request = require('supertest');

describe('Records API', () => {
  let app;
  let server;
  let authToken;
  let testRecordId;
  let otherRecordId;
  let sectionToken;
  const fixture = { section: 'INVES', dateReceived: '2026-02-18', subjectText: 'Fixture lookup', actionTaken: 'REVIEW', concernedUnits: 'IND', dateSent: '2026-02-19' };
  async function createRecord(fields) {
    const response = await request(app).post('/records').set('Authorization', 'Bearer ' + authToken).send(fields).expect(200);
    expect(response.body.id).toBeDefined();
    return response.body.id;
  }

  beforeAll(async () => {
    const appModule = require('../index');
    app = appModule.app;
    
    // Initialize server and database
    server = await appModule.startServer();
    
    await new Promise(resolve => setTimeout(resolve, 500));

    // Login to get auth token
    const loginResponse = await require('./loginMc')(app);
    
    authToken = loginResponse.body.token;
    testRecordId = await createRecord(fixture);
    otherRecordId = await createRecord({ section: 'OPN', dateReceived: '2025-11-01', subjectText: 'Earlier record', actionTaken: 'FILED', concernedUnits: 'OMD', dateSent: '2025-11-02' });
    const sectionLogin = await require('./loginMc').login(app, 'NUP Tala - INVES', 'password');
    expect(sectionLogin.status).toBe(200);
    sectionToken = sectionLogin.body.token;
  });

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
  });

  test('saves, appends, opens and removes individual attachments with version checks', async () => {
    const auth = 'Bearer ' + authToken;
    const created = await request(app).post('/records').set('Authorization', auth)
      .field('record', JSON.stringify({ ...fixture, subjectText: '', section: 'OPN' }))
      .attach('file', Buffer.from('first'), 'memo.pdf')
      .attach('file', Buffer.from('second'), 'annex.docx').expect(200);
    const base = '/records/' + created.body.id;
    const [first, second] = created.body.attachments;
    expect(first.name).toBe('memo.pdf');
    expect(second.name).toBe('annex.docx');
    await request(app).get(second.url).set('Authorization', 'Bearer ' + sectionToken).expect(403);
    const csv = await request(app).post('/export/csv').set('Authorization', auth).send({ section: 'OPN' }).expect(200);
    expect(csv.text).toContain('memo.pdf | annex.docx');
    await request(app).get(base + '/file').query({ file: second.url }).set('Authorization', 'Bearer ' + sectionToken).expect(403);
    const opened = await request(app).get(base + '/file').query({ file: second.url }).set('Authorization', auth).expect(200);
    expect(opened.headers['content-disposition']).toContain('annex.docx');
    const edited = await request(app).put(base).set('Authorization', auth)
      .field('record', JSON.stringify({ version: created.body.version, removeFiles: [first.url] }))
      .attach('file', Buffer.from('third'), 'memo.pdf').expect(200);
    expect(edited.body.attachments.map(file => file.name)).toEqual(['annex.docx', 'memo.pdf']);
    expect(edited.body.subjectFileUrl).toBe(second.url);
    await request(app).get(base + '/file').query({ file: first.url }).set('Authorization', auth).expect(404);
    await request(app).put(base).set('Authorization', auth)
      .field('record', JSON.stringify({ version: created.body.version }))
      .attach('file', Buffer.from('stale'), 'stale.pdf').expect(409);
    const appended = await request(app).post(base + '/upload').set('Authorization', auth)
      .attach('file', Buffer.from('extra'), 'extra.pdf').expect(200);
    expect(appended.body.attachments).toHaveLength(3);
    await request(app).post(base + '/upload').set('Authorization', auth)
      .attach('file', Buffer.from('valid'), 'valid.pdf')
      .attach('file', Buffer.from('bad'), 'bad.txt').expect(400);
    const saved = await request(app).get(base).set('Authorization', auth).expect(200);
    expect(saved.body.attachments).toEqual(appended.body.attachments);
    await request(app).delete(base).set('Authorization', auth).expect(200);
  });

  test('appending to an older single-file record preserves the original upload', async () => {
    const { db } = require('../lib/db');
    const url = '/uploads/original.pdf';
    const row = await db.createRecord({ ...fixture, mcCtrlNo: 'legacy', sectionCtrlNo: 'legacy', subjectFileUrl: url });
    const auth = 'Bearer ' + authToken;
    const base = '/records/' + row.id;
    const result = await request(app).post(base + '/upload').set('Authorization', auth)
      .attach('file', Buffer.from('new'), 'new.docx').expect(200);
    expect(result.body.attachments.map(file => file.name)).toEqual(['original.pdf', 'new.docx']);
    const removed = await request(app).delete(base + '/file').query({ file: result.body.attachments[1].url })
      .set('Authorization', auth).expect(200);
    expect(removed.body.attachments).toEqual([{ name: 'original.pdf', url }]);
    await request(app).delete(base).set('Authorization', auth).expect(200);
  });

  test('create and edit reject incomplete referrals but accept independent action fields', async () => {
    const auth = 'Bearer ' + authToken;
    const blank = { actionTaken: '', concernedUnits: '', dateSent: '' };
    for (const fields of [
      { referredTo: 'PCIDT - CAV' }, { dateReferred: '2026-02-19' },
    ]) {
      await request(app).post('/records').set('Authorization', auth).send({ ...fixture, ...fields }).expect(400);
      await request(app).put('/records/' + testRecordId).set('Authorization', auth).send(fields).expect(400);
    }
    for (const fields of [
      { actionTaken: 'FILED' }, { concernedUnits: 'IND' }, { dateSent: '2026-02-19' },
      { actionTaken: 'FILED', concernedUnits: 'IND', dateSent: '   ' },
      { actionTaken: 'FILED', dateSent: '2026-02-19' },
      { concernedUnits: 'IND', dateSent: '2026-02-19' },
    ]) {
      const body = { ...blank, ...fields };
      const id = await createRecord({ ...fixture, subjectText: 'Independent action', ...body });
      await request(app).put('/records/' + id).set('Authorization', auth).send(blank).expect(200);
      await request(app).put('/records/' + id).set('Authorization', auth).send(body).expect(200);
      await request(app).delete('/records/' + id).set('Authorization', auth).expect(200);
    }
    const base = '/records/' + testRecordId;
    await request(app).put(base).set('Authorization', auth).send({ dateSent: '' }).expect(200);
    await request(app).put(base).set('Authorization', auth)
      .send({ referredTo: 'PCIDT - CAV', dateReferred: 'Today' }).expect(200);
    await request(app).put(base).set('Authorization', auth).send({ referredTo: '' }).expect(400);
    await request(app).put(base).set('Authorization', auth).send({ referredTo: '', dateReferred: '' }).expect(200);
  });

  test('re-evaluates stored pending status and checks the selected assigned section through day 30', async () => {
    const { db } = require('../lib/db');
    const id = await createRecord({ section: 'OPN', dateReceived: '2001-01-01', targetDate: '2001-01-03', subjectText: 'Day boundary' });
    const username = 'NUP San Pedro';
    await db.securityTransaction(async q => {
      await q("UPDATE records SET status='Pending' WHERE id=?", [id]);
      await q('UPDATE users SET section=? WHERE username=?', ['["ADM","OPN"]', username]);
    });
    const login = await require('./loginMc').login(app, username, 'password');
    const auth = 'Bearer ' + login.body.token;
    const list = await request(app).get('/records').set('Authorization', auth).expect(200);
    expect(list.body.records.find(row => row.id === id).status).toBe('Overdue');
    const check = section => request(app).get('/records/check-duplicate')
      .query({ subjectText: 'day boundary', section, dateReceived: '2001-01-31' })
      .set('Authorization', auth).expect(200);
    expect((await check('OPN')).body.matches.map(row => row.id)).toEqual([id]);
    expect((await check('ADM')).body.matches).toEqual([]);
    await request(app).delete('/records/' + id).set('Authorization', 'Bearer ' + authToken).expect(200);
  });

  test('preserves custom remarks and rejects duplicate content even under different names', async () => {
    const auth = 'Bearer ' + authToken;
    const remarks = 'Email / delivered by courier, signed';
    const payload = { ...fixture, remarksCustom: true, remarksCustomText: remarks };
    await request(app).post('/records').set('Authorization', auth).field('record', JSON.stringify(payload))
      .attach('file', Buffer.from('same'), 'one.pdf').attach('file', Buffer.from('same'), 'two.pdf').expect(400);
    const saved = await request(app).post('/records').set('Authorization', auth).field('record', JSON.stringify(payload))
      .attach('file', Buffer.from('same'), 'one.pdf').expect(200);
    const url = '/records/' + saved.body.id;
    await request(app).post(url + '/upload').set('Authorization', auth)
      .attach('file', Buffer.from('same'), 'again.pdf').expect(400);
    const edit = await request(app).put(url).set('Authorization', auth).send({ fromValue: 'IND' }).expect(200);
    expect(edit.body.remarks).toBe(remarks);
    const list = await request(app).get('/records').set('Authorization', auth).expect(200);
    expect(list.body.records.find(row => row.id === saved.body.id).remarksText).toBe(remarks);
    const csv = await request(app).post('/export/csv').set('Authorization', auth).send({}).expect(200);
    expect(csv.text).toContain(remarks);
    expect(csv.text).toContain('02/18/2026');
    await request(app).get('/records/check-duplicate?section=OPN&subjectText=Memo')
      .set('Authorization', 'Bearer ' + sectionToken).expect(403);
    await request(app).delete(url).set('Authorization', auth).expect(200);
  });

  describe('POST /records', () => {
    test('ignores manual section numbers on create and edit', async () => {
      const auth = 'Bearer ' + authToken;
      const fields = { section: 'ADM', dateReceived: '2026-02-20', subjectText: 'Manual section control number' };
      const { body: manual } = await request(app).post('/records').set('Authorization', auth)
        .send({ ...fields, sectionCtrlNo: '  ADM-MANUAL  ' }).expect(200);
      expect(manual.sectionCtrlNo).toMatch(/-ADM-260220-01$/);
      expect(manual.mcCtrlNo).toMatch(/-MC-2026-0220-01$/);

      const { body: edited } = await request(app).put('/records/' + manual.id).set('Authorization', auth)
        .send({ sectionCtrlNo: 'ADM-CORRECTED', version: manual.version }).expect(200);
      expect(edited.sectionCtrlNo).toBe(manual.sectionCtrlNo);
      expect(edited.mcCtrlNo).toBe(manual.mcCtrlNo);

      const { body: blankEdit } = await request(app).put('/records/' + manual.id).set('Authorization', auth)
        .send({ sectionCtrlNo: ' ', version: edited.version }).expect(200);
      expect(blankEdit.sectionCtrlNo).toBe(manual.sectionCtrlNo);

      const { body: automatic } = await request(app).post('/records').set('Authorization', auth)
        .send({ ...fields, subjectText: 'Automatic section control number' }).expect(200);
      expect(automatic.sectionCtrlNo).toMatch(/-ADM-260220-02$/);
      expect(automatic.mcCtrlNo).toMatch(/-MC-2026-0220-02$/);
    });

    test('should create a new record with valid data', async () => {
      const newRecord = {
        section: 'INVES',
        dateReceived: '2026-02-18',
        subjectText: 'Employee Request',
        fromValue: 'IND',
        receivedBy: 'NUP Tala',
        actionTaken: '', concernedUnits: '', dateSent: ''
      };

      const response = await request(app)
        .post('/records')
        .set('Authorization', `Bearer ${authToken}`)
        .send(newRecord);

      expect(response.status).toBe(200);
      expect(response.body.id).toBeDefined();
      expect(response.body.mcCtrlNo).toBeDefined();
      expect(response.body.section).toBe(newRecord.section);
      expect(response.body.status).toBe('Pending');
      

    });

    test('should reject record creation without authentication', async () => {
      const response = await request(app)
        .post('/records')
        .send({
          section: 'IT',
          dateReceived: '2026-02-18'
        });

      expect(response.status).toBe(401);
    });

    test('should reject record with missing required fields', async () => {
      const response = await request(app)
        .post('/records')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          section: 'HR'
          // Missing other required fields
        });

      expect(response.status).toBe(400);
    });

    test('should auto-generate control number', async () => {
      const response = await request(app)
        .post('/records')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          section: 'INVES',
          dateReceived: '2026-02-18',
          subjectText: 'Auto ctrl test',
          fromValue: 'IND',
          targetDate: '2026-03-01',
          receivedBy: 'NUP Tala',
          actionTaken: 'DRAFTED',
          concernedUnits: '', dateSent: ''
        });

      expect(response.status).toBe(200);
      expect(response.body.mcCtrlNo).toBeDefined();
      expect(response.body.dateSent).toBe('');
      expect(response.body.concernedUnits).toBe('');
    });
  });

  describe('GET /records', () => {
    test('should get all records', async () => {
      const response = await request(app)
        .get('/records')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.records)).toBe(true);
      expect(response.body.records.length).toBeGreaterThan(0);
    });

    test('should filter records by section', async () => {
      const response = await request(app)
        .get('/records?section=OPN')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.records)).toBe(true);
      expect(response.body.records.map(row => row.id)).toEqual([otherRecordId]);
      response.body.records.forEach(record => {
        expect(record.section).toBe('OPN');
      });
    });

    test('should filter records by date range', async () => {
      const response = await request(app)
        .get('/records?startDate=2026-01-01&endDate=2026-12-31')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.records)).toBe(true);
      expect(response.body.records.map(row => row.id)).toContain(testRecordId);
      expect(response.body.records.map(row => row.id)).not.toContain(otherRecordId);
    });

    test('should filter records by action taken', async () => {
      const response = await request(app)
        .get('/records?actionTaken=REVIEW')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.records)).toBe(true);
      expect(response.body.records.map(row => row.id)).toEqual([testRecordId]);
    });

    test('should search records by query string', async () => {
      const response = await request(app)
        .get('/records?search=fixture')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.records)).toBe(true);
      expect(response.body.records.map(row => row.id)).toEqual([testRecordId]);
    });
  });

  test('section statistics and lists exclude records from other sections', async () => {
    const stats = await request(app).get('/records/stats').set('Authorization', 'Bearer ' + sectionToken).expect(200);
    expect(Object.keys(stats.body.bySection)).toEqual(['INVES']);
    expect(stats.body.totalRecords).toBe(stats.body.bySection.INVES);
    const list = await request(app).get('/records?section=OPN').set('Authorization', 'Bearer ' + sectionToken).expect(200);
    expect(list.body.records).toEqual([]);
  });

  describe('GET /records/:id', () => {
    test('should get a specific record by id', async () => {
      const response = await request(app)
        .get(`/records/${testRecordId}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(testRecordId);
    });

    test('should return 404 for non-existent record', async () => {
      const response = await request(app)
        .get('/records/999999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(404);
    });
  });

  describe('PUT /records/:id', () => {
    test('should update a record', async () => {
      const updates = {
        actionTaken: 'Completed',
        remarksCustom: true, remarksCustomText: 'Updated remarks'
      };

      const response = await request(app)
        .put(`/records/${testRecordId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(updates);

      expect(response.status).toBe(200);
      expect(response.body.actionTaken).toBe(updates.actionTaken);
      expect(response.body.remarks).toBe(updates.remarksCustomText);
    });

    test('should return 404 when updating non-existent record', async () => {
      const response = await request(app)
        .put('/records/999999')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ actionTaken: 'Completed' });

      expect(response.status).toBe(404);
    });

    test('should maintain control number when updating', async () => {
      const getResponse = await request(app)
        .get(`/records/${testRecordId}`)
        .set('Authorization', `Bearer ${authToken}`);
      
      expect(getResponse.status).toBe(200);
      expect(getResponse.body.mcCtrlNo).toBeTruthy();
      const originalControlNumber = getResponse.body.mcCtrlNo;

      const updateResponse = await request(app)
        .put(`/records/${testRecordId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ remarks: 'Changed remarks' });

      expect(updateResponse.status).toBe(200);
      expect(updateResponse.body.mcCtrlNo).toBe(originalControlNumber);
    });
  });

  describe('DELETE /records/:id', () => {
    test('should delete a record', async () => {
      // Create a record to delete
      const createResponse = await request(app)
        .post('/records')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          section: 'Finance',
          dateReceived: '2026-02-18',
          from: 'To Delete',
          nature: 'Test',
          classification: 'Internal',
          actionTaken: 'Filed', concernedUnits: 'IND', dateSent: '2026-02-18'
        });

      const recordId = createResponse.body.id;

      const deleteResponse = await request(app)
        .delete(`/records/${recordId}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(deleteResponse.status).toBe(200);

      // Verify record is deleted
      const getResponse = await request(app)
        .get(`/records/${recordId}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(getResponse.status).toBe(404);
    });

    test('should return 404 when deleting non-existent record', async () => {
      const response = await request(app)
        .delete('/records/999999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(404);
    });
  });

  describe('POST /export', () => {
    test('should export records to Excel', async () => {
      const response = await request(app)
        .post('/export').send({})
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toMatch(/spreadsheet/);
      expect(response.headers['content-disposition']).toMatch(/attachment/);
    });

    test('exports filtered records with separate attachment columns', async () => {
      await request(app).post('/records/' + otherRecordId + '/upload')
        .set('Authorization', 'Bearer ' + authToken)
        .attach('file', Buffer.from('one'), 'letter.pdf')
        .attach('file', Buffer.from('two'), 'appendix.docx').expect(200);
      const response = await request(app)
        .post('/export').send({ section: 'OPN' })
        .buffer(true).parse((res, done) => {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
          res.on('error', done);
        })
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      const workbook = new (require('exceljs').Workbook)();
      await workbook.xlsx.load(response.body);
      const sheet = workbook.getWorksheet('Records');
      expect(sheet.actualRowCount).toBe(2);
      expect(sheet.getCell('C2').value).toBe('OPN');
      expect(sheet.getCell('E2').value).toBe('Earlier record');
      expect(sheet.getCell('O2').text).toBe('letter.pdf');
      expect(sheet.getCell('P2').text).toBe('appendix.docx');
    });
  });

  describe('GET /records/stats', () => {
    test('should return statistics', async () => {
      const response = await request(app)
        .get('/records/stats')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.totalRecords).toBeDefined();
      expect(response.body.bySection.OPN).toBe(1);
      expect(response.body.byActionTaken.FILED).toBe(1);
    });

    test('should filter statistics by date range', async () => {
      const response = await request(app)
        .get('/records/stats?startDate=2026-01-01&endDate=2026-12-31')
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.totalRecords).toBeGreaterThan(0);
      expect(response.body.bySection.OPN).toBeUndefined();
    });
  });
});
