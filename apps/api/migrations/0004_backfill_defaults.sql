-- Give businesses created before the modules release the same starter data new businesses get. Idempotent.
INSERT INTO grades (id,business_id,name,rank,sellable)
  SELECT gen_random_uuid()::text, b.id, g.name, g.rank, g.sellable FROM businesses b CROSS JOIN (VALUES ('A',0,true),('B',1,true),('C',2,true),('Rejected',3,false)) AS g(name,rank,sellable)
  WHERE NOT EXISTS (SELECT 1 FROM grades x WHERE x.business_id=b.id);
INSERT INTO pack_formats (id,business_id,name,net_g)
  SELECT gen_random_uuid()::text, b.id, f.name, f.net_g FROM businesses b CROSS JOIN (VALUES ('1 kg',1000),('2 kg',2000),('5 kg',5000),('10 kg',10000),('15 kg',15000),('20 kg',20000)) AS f(name,net_g)
  WHERE NOT EXISTS (SELECT 1 FROM pack_formats x WHERE x.business_id=b.id);
INSERT INTO crate_types (id,business_id,name,max_g,tare_g)
  SELECT gen_random_uuid()::text, b.id, 'Standard 25 kg', 25000, 1800 FROM businesses b WHERE NOT EXISTS (SELECT 1 FROM crate_types x WHERE x.business_id=b.id);
