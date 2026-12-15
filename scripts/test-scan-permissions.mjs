import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

// Real PostgreSQL constraints, triggers, ACLs, and RLS in an isolated PGlite
// database. Supabase-managed auth/storage schemas are fixtures; no network or
// hosted project is used.
const db = await PGlite.create({ extensions: { uuid_ossp } });
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = {
  owner: id(1),
  household: id(2),
  collaborator: id(3),
  contractor: id(4),
  stranger: id(5),
  free: id(6),
  pro: id(7),
  cascade: id(8),
};
const sharedProperty = id(100);
const sharedArea = id(110);
const otherArea = id(111);
const sharedScan = id(120);
const sharedAnnotation = id(130);

const setUser = async (userId) => {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    userId,
  ]);
  await db.exec('set role authenticated');
};

const resetRole = async () => {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
};

const scanPath = (propertyId, scanId) => `${propertyId}/${scanId}.glb`;

const insertScan = async ({
  scanId,
  propertyId,
  areaId = null,
  name = 'Living room scan',
  sizeBytes = 1024,
  createdBy,
}) =>
  db.query(
    `insert into public.property_scans (
       id, property_id, area_id, name, format, storage_path, size_bytes,
       created_by
     ) values ($1, $2, $3, $4, 'glb', $5, $6, $7)
     returning id, created_by`,
    [
      scanId,
      propertyId,
      areaId,
      name,
      scanPath(propertyId, scanId),
      sizeBytes,
      createdBy,
    ],
  );

const visibleCount = async (table, where = 'true', params = []) =>
  (
    await db.query(
      `select count(*)::integer as count from ${table} where ${where}`,
      params,
    )
  ).rows[0].count;

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as
      $$ select current_user::text $$;
    create schema storage;
    create table storage.buckets(
      id text primary key,
      name text,
      public boolean,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table storage.objects(
      id uuid default gen_random_uuid() primary key,
      bucket_id text,
      name text,
      owner uuid
    );
    alter table storage.objects enable row level security;
    grant usage on schema public, auth, storage to authenticated, anon;
    grant select, insert, update, delete on storage.objects to authenticated;
  `);

  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(migrations))
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    try {
      await db.exec(await readFile(new URL(file, migrations), 'utf8'));
    } catch (error) {
      throw new Error(`Migration ${file}: ${error.message}`, { cause: error });
    }
  }

  await db.exec(`
    grant select, insert, update, delete on
      public.properties,
      public.areas,
      public.notes,
      public.households,
      public.household_members,
      public.property_collaborators,
      public.contractor_area_access
    to authenticated;
  `);

  for (const userId of Object.values(users)) {
    await db.query('insert into auth.users(id) values ($1)', [userId]);
  }
  for (const userId of [users.owner, users.pro, users.cascade]) {
    await db.query(
      `insert into public.user_entitlements (
         user_id, plan, status, current_period_end
       ) values ($1, 'pro', 'active', null)`,
      [userId],
    );
  }

  await db.query(
    'insert into public.properties(id, name, user_id) values ($1,$2,$3)',
    [sharedProperty, 'Shared home', users.owner],
  );
  await db.query(
    'insert into public.areas(id, name, property_id) values ($1,$2,$3),($4,$5,$3)',
    [sharedArea, 'Living room', sharedProperty, otherArea, 'Kitchen'],
  );
  const householdId = (
    await db.query('select household_id from public.properties where id=$1', [
      sharedProperty,
    ])
  ).rows[0].household_id;
  await db.query(
    `insert into public.household_members(household_id,user_id,role,invited_by)
     values ($1,$2,'member',$3)`,
    [householdId, users.household, users.owner],
  );
  await db.query(
    `insert into public.property_collaborators(property_id,user_id,role,status,invited_by)
     values ($1,$2,'member','active',$3)`,
    [sharedProperty, users.collaborator, users.owner],
  );
  await db.query(
    `insert into public.contractor_area_access(
       id,area_id,owner_user_id,contractor_user_id,contractor_email
     ) values ($1,$2,$3,$4,'contractor@example.invalid')`,
    [id(140), sharedArea, users.owner, users.contractor],
  );

  await setUser(users.owner);
  const inserted = await insertScan({
    scanId: sharedScan,
    propertyId: sharedProperty,
    areaId: sharedArea,
    createdBy: users.stranger,
  });
  assert.equal(
    inserted.rows[0].created_by,
    users.owner,
    'the insert trigger forces created_by to auth.uid()',
  );
  await db.query(
    `insert into public.scan_annotations(
       id,scan_id,position_x,position_y,position_z,category,title,created_by
     ) values ($1,$2,1.25,-2,0.5,'structural','Header beam',$3)`,
    [sharedAnnotation, sharedScan, users.stranger],
  );
  assert.equal(
    (
      await db.query('select created_by from scan_annotations where id=$1', [
        sharedAnnotation,
      ])
    ).rows[0].created_by,
    users.owner,
  );
  await db.query(
    'insert into storage.objects(bucket_id,name,owner) values ($1,$2,$3)',
    ['scans', scanPath(sharedProperty, sharedScan), users.owner],
  );

  for (const [index, userId] of [
    users.owner,
    users.household,
    users.collaborator,
  ].entries()) {
    await setUser(userId);
    assert.equal(await visibleCount('property_scans'), 1);
    assert.equal(await visibleCount('scan_annotations'), 1);
    assert.equal(
      await visibleCount('storage.objects', "bucket_id = 'scans'"),
      1,
    );
    assert.equal(
      (
        await db.query(
          'update property_scans set name=$1 where id=$2 returning id',
          [`Shared scan ${index}`, sharedScan],
        )
      ).rows.length,
      1,
    );
    assert.equal(
      (
        await db.query(
          'update scan_annotations set body=$1 where id=$2 returning id',
          [`Updated by manager ${index}`, sharedAnnotation],
        )
      ).rows.length,
      1,
    );

    const ownScanId = id(150 + index);
    const ownAnnotationId = id(160 + index);
    const ownRow = await insertScan({
      scanId: ownScanId,
      propertyId: sharedProperty,
      createdBy: users.stranger,
    });
    assert.equal(ownRow.rows[0].created_by, userId);
    await db.query(
      `insert into scan_annotations(
         id,scan_id,position_x,position_y,position_z,title
       ) values ($1,$2,0,0,0,'Manager pin')`,
      [ownAnnotationId, ownScanId],
    );
    await db.query(
      'insert into storage.objects(bucket_id,name,owner) values ($1,$2,$3)',
      ['scans', scanPath(sharedProperty, ownScanId), userId],
    );
    assert.equal(
      (
        await db.query(
          "delete from storage.objects where bucket_id='scans' and name=$1 returning id",
          [scanPath(sharedProperty, ownScanId)],
        )
      ).rows.length,
      1,
    );
    assert.equal(
      (
        await db.query(
          'delete from scan_annotations where id=$1 returning id',
          [ownAnnotationId],
        )
      ).rows.length,
      1,
    );
    assert.equal(
      (
        await db.query('delete from property_scans where id=$1 returning id', [
          ownScanId,
        ])
      ).rows.length,
      1,
    );
  }

  // A scan can survive deletion of a collaborator account. The foreign-key
  // ON DELETE SET NULL action must not be undone by creator immutability.
  const survivingScan = id(169);
  const survivingAnnotation = id(179);
  await setUser(users.collaborator);
  await insertScan({
    scanId: survivingScan,
    propertyId: sharedProperty,
    createdBy: users.collaborator,
  });
  await db.query(
    `insert into scan_annotations(
       id,scan_id,position_x,position_y,position_z,title
     ) values ($1,$2,0,0,0,'Surviving pin')`,
    [survivingAnnotation, survivingScan],
  );
  await resetRole();
  await db.query('delete from auth.users where id=$1', [users.collaborator]);
  assert.equal(
    (
      await db.query('select created_by from property_scans where id=$1', [
        survivingScan,
      ])
    ).rows[0].created_by,
    null,
    'a surviving scan nulls the deleted creator',
  );
  assert.equal(
    (
      await db.query('select created_by from scan_annotations where id=$1', [
        survivingAnnotation,
      ])
    ).rows[0].created_by,
    null,
    'a surviving annotation nulls the deleted creator',
  );

  for (const userId of [users.stranger, users.contractor]) {
    await setUser(userId);
    assert.equal(await visibleCount('property_scans'), 0);
    assert.equal(await visibleCount('scan_annotations'), 0);
    assert.equal(
      await visibleCount('storage.objects', "bucket_id = 'scans'"),
      0,
    );
    await assert.rejects(
      insertScan({
        scanId: id(170 + Number(userId.slice(-1))),
        propertyId: sharedProperty,
        createdBy: userId,
      }),
      { code: '42501' },
    );
    await assert.rejects(
      db.query(
        `insert into scan_annotations(
           scan_id,position_x,position_y,position_z,title
         ) values ($1,0,0,0,'Blocked')`,
        [sharedScan],
      ),
      { code: '42501' },
    );
    await assert.rejects(
      db.query(
        'insert into storage.objects(bucket_id,name,owner) values ($1,$2,$3)',
        ['scans', scanPath(sharedProperty, sharedScan), userId],
      ),
      { code: '42501' },
    );
  }

  await resetRole();
  await db.exec('set role anon');
  for (const table of ['property_scans', 'scan_annotations']) {
    await assert.rejects(db.query(`select * from ${table}`), { code: '42501' });
    await assert.rejects(db.query(`delete from ${table}`), { code: '42501' });
  }
  await assert.rejects(
    db.query("select * from storage.objects where bucket_id='scans'"),
    { code: '42501' },
  );

  await resetRole();
  const strangerProperty = id(180);
  await db.query(
    'insert into public.properties(id,name,user_id) values ($1,$2,$3)',
    [strangerProperty, 'Other home', users.stranger],
  );
  await setUser(users.stranger);
  const claimedScanId = id(181);
  await assert.rejects(
    db.query(
      `insert into property_scans(
         id,property_id,name,format,storage_path,size_bytes
       ) values ($1,$2,'Claim','glb',$3,1024)`,
      [
        claimedScanId,
        strangerProperty,
        scanPath(sharedProperty, claimedScanId),
      ],
    ),
    { code: '23514' },
  );

  await setUser(users.owner);
  await assert.rejects(
    db.query('delete from property_scans where id=$1', [sharedScan]),
    {
      code: 'P0001',
      message: 'Delete the 3D scan file before deleting its record',
    },
  );
  assert.equal(
    await visibleCount('property_scans', 'id=$1', [sharedScan]),
    1,
    'metadata remains while its bound object exists',
  );

  await setUser(users.owner);
  for (const sizeBytes of [0, 157286401]) {
    const invalidScanId = id(190 + (sizeBytes === 0 ? 0 : 1));
    await assert.rejects(
      insertScan({
        scanId: invalidScanId,
        propertyId: sharedProperty,
        sizeBytes,
        createdBy: users.owner,
      }),
      { code: '23514' },
    );
  }
  const foreignProperty = id(192);
  await db.query(
    'insert into public.properties(id,name,user_id) values ($1,$2,$3)',
    [foreignProperty, 'Second owner home', users.owner],
  );
  const foreignArea = id(193);
  await db.query(
    'insert into public.areas(id,name,property_id) values ($1,$2,$3)',
    [foreignArea, 'Garage', foreignProperty],
  );
  await assert.rejects(
    insertScan({
      scanId: id(194),
      propertyId: sharedProperty,
      areaId: foreignArea,
      createdBy: users.owner,
    }),
    {
      code: '23514',
      message:
        'The selected area must belong to the same property as the 3D scan',
    },
  );
  await assert.rejects(
    db.query(
      'update property_scans set property_id=$1,storage_path=$2 where id=$3',
      [foreignProperty, scanPath(foreignProperty, sharedScan), sharedScan],
    ),
    { code: '23514', message: 'A 3D scan cannot be moved after it is created' },
  );
  await assert.rejects(
    db.query(
      `insert into scan_annotations(
         scan_id,position_x,position_y,position_z,title
       ) values ($1,'Infinity',0,0,'Infinite pin')`,
      [sharedScan],
    ),
    { code: '23514' },
  );
  await assert.rejects(
    db.query(
      `insert into scan_annotations(
         scan_id,position_x,position_y,position_z,normal_x,title
       ) values ($1,0,0,0,1,'Partial normal')`,
      [sharedScan],
    ),
    { code: '23514' },
  );

  await resetRole();
  await db.query('insert into public.beta_access(user_id) values ($1)', [
    users.free,
  ]);
  const freePropertyOne = id(200);
  const freePropertyTwo = id(201);
  await setUser(users.free);
  await db.query(
    'insert into properties(id,name,user_id) values ($1,$2,$3),($4,$5,$3)',
    [freePropertyOne, 'Free one', users.free, freePropertyTwo, 'Free two'],
  );
  await resetRole();
  await db.query('delete from public.beta_access where user_id=$1', [
    users.free,
  ]);
  await setUser(users.free);
  await insertScan({
    scanId: id(202),
    propertyId: freePropertyOne,
    createdBy: users.free,
  });
  await assert.rejects(
    insertScan({
      scanId: id(203),
      propertyId: freePropertyTwo,
      createdBy: users.free,
    }),
    { code: 'P0001', message: 'The free plan allows 1 3D scan' },
  );

  const proProperty = id(210);
  await resetRole();
  await db.query('insert into properties(id,name,user_id) values ($1,$2,$3)', [
    proProperty,
    'Pro home',
    users.pro,
  ]);
  await setUser(users.pro);
  const proScans = [];
  for (let index = 0; index < 20; index += 1) {
    const scanId = id(220 + index);
    proScans.push(scanId);
    await insertScan({
      scanId,
      propertyId: proProperty,
      createdBy: users.pro,
    });
  }
  await assert.rejects(
    insertScan({
      scanId: id(240),
      propertyId: proProperty,
      createdBy: users.pro,
    }),
    { code: 'P0001', message: 'The Pro plan allows 20 3D scans' },
  );
  await db.query(
    `insert into scan_annotations(
       id,scan_id,position_x,position_y,position_z,title
     )
     select gen_random_uuid(), $1, value, 0, 0, 'Pin ' || value::text
     from generate_series(1, 500) as value`,
    [proScans[0]],
  );
  assert.equal(
    await visibleCount('scan_annotations', 'scan_id=$1', [proScans[0]]),
    500,
  );
  await assert.rejects(
    db.query(
      `insert into scan_annotations(
         scan_id,position_x,position_y,position_z,title
       ) values ($1,501,0,0,'Too many')`,
      [proScans[0]],
    ),
    { code: 'P0001', message: 'A 3D scan can have up to 500 annotations' },
  );

  const cascadeProperty = id(250);
  const cascadeScan = id(251);
  const cascadeAnnotation = id(252);
  await resetRole();
  await db.query('insert into properties(id,name,user_id) values ($1,$2,$3)', [
    cascadeProperty,
    'Cascade home',
    users.cascade,
  ]);
  await setUser(users.cascade);
  await insertScan({
    scanId: cascadeScan,
    propertyId: cascadeProperty,
    createdBy: users.cascade,
  });
  await db.query(
    `insert into scan_annotations(
       id,scan_id,position_x,position_y,position_z,title
     ) values ($1,$2,0,0,0,'Cascade pin')`,
    [cascadeAnnotation, cascadeScan],
  );
  await db.query(
    'insert into storage.objects(bucket_id,name,owner) values ($1,$2,$3)',
    ['scans', scanPath(cascadeProperty, cascadeScan), users.cascade],
  );
  await assert.rejects(
    db.query('delete from properties where id=$1 returning id', [
      cascadeProperty,
    ]),
    {
      code: 'P0001',
      message: 'Delete the 3D scan file before deleting its record',
    },
  );
  assert.equal(
    await visibleCount('property_scans', 'id=$1', [cascadeScan]),
    1,
    'property cascade cannot orphan a bound scan object',
  );
  await db.query(
    "delete from storage.objects where bucket_id='scans' and name=$1",
    [scanPath(cascadeProperty, cascadeScan)],
  );
  assert.equal(
    (
      await db.query('delete from properties where id=$1 returning id', [
        cascadeProperty,
      ])
    ).rows.length,
    1,
  );
  await resetRole();
  assert.equal(await visibleCount('property_scans', 'id=$1', [cascadeScan]), 0);
  assert.equal(
    await visibleCount('scan_annotations', 'id=$1', [cascadeAnnotation]),
    0,
  );

  const bucket = (
    await db.query(
      "select public,file_size_limit,allowed_mime_types from storage.buckets where id='scans'",
    )
  ).rows[0];
  assert.deepEqual(bucket, {
    public: false,
    file_size_limit: 157286400,
    allowed_mime_types: ['model/gltf-binary', 'application/octet-stream'],
  });
  for (const functionName of [
    'current_user_can_manage_scan_records(uuid)',
    'current_user_can_insert_scan_object(text)',
    'current_user_can_access_scan_object(text)',
  ]) {
    assert.equal(
      (
        await db.query('select has_function_privilege($1,$2,$3) as allowed', [
          'anon',
          `public.${functionName}`,
          'EXECUTE',
        ])
      ).rows[0].allowed,
      false,
      `anon cannot execute ${functionName}`,
    );
  }

  console.log(
    '3D scan permissions passed: manager CRUD, contractor/stranger/anon denial, exact path binding, size/coordinate checks, plan and annotation limits, private storage, and property cascades.',
  );
} finally {
  await db.close();
}
