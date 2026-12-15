-- TESTDATA-12 leave, objection and holiday rows. Marker: TESTDATA-12. Rollback: testdata12-leaves-rollback.sql (tested inside a transaction, leaves zero rows).
delete from attendance_disputes where reason like 'TESTDATA-12%';
delete from attendance_leaves where reason like 'TESTDATA-12%';
delete from attendance_holidays where name like '%TESTDATA-12%';
