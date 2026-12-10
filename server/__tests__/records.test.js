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
  const fixture = { section: 'INVES', dateReceived: '2026-02-18', subjectText: 'Fixture lookup', actionTaken: 'REVIEW' };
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
    otherRecordId = await createRecord({ section: 'OPN', dateReceived: '2025-11-01', subjectText: 'Earlier record', actionTaken: 'FILED' });
    const sectionLogin = await require('./loginMc').login(app, 'NUP Tala - INVES', 'password');
    expect(sectionLogin.status).toBe(200);
    sectionToken = sectionLogin.body.token;
  });

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
  });

  describe('POST /records', () => {
    test('should create a new record with valid data', async () => {
      const newRecord = {
        section: 'INVES',
        dateReceived: '2026-02-18',
        subjectText: 'Employee Request',
        fromValue: 'IND',
        receivedBy: 'NUP Tala',
        actionTaken: 'DRAFTED',
        concernedUnits: 'IND'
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
          concernedUnits: 'IND'
        });

      expect(response.status).toBe(200);
      expect(response.body.mcCtrlNo).toBeDefined();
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
          actionTaken: 'Filed'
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

    test('should export filtered records', async () => {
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
