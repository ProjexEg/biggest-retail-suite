-- 80: a held return answers about the invoice it was asked about.
--
-- post_unmatched_return treated an existing document number as "this request, again" without checking which invoice it
-- belonged to. Reusing a number for a second invoice got the first return back and a success the caller could not see
-- through, while the return he meant was never written. 0271 checks the invoice and refuses with
-- RETURN_DOCUMENT_NO_EXISTS, the same answer post_sale_return gives for a sale.

select t.logout();

insert into public.models(id,company_id,code,name,base_price_minor) values
  ('ccdd0000-0000-4000-8000-000000000401','10000000-0000-4000-8000-000000000001','RET80','Return 80 model',10000);
insert into public.variants(id,model_id,sku,template_version,size,color_code,color_name) values
  ('ccdd0000-0000-4000-8000-000000000402','ccdd0000-0000-4000-8000-000000000401','RET80-M','1','M','BLK','اسود');

-- No sale carries either invoice number, so both calls take the held-return path.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');

select t.ok(
  public.post_unmatched_return('20000000-0000-4000-8000-000000000001', 'INV80-A', 'DOC80', 'سبب',
    '[{"variantId":"ccdd0000-0000-4000-8000-000000000402","quantity":1,"refundMinor":0}]'::jsonb) is not null,
  'a return is held by its invoice number when the sale has not arrived');

select t.ok(
  public.post_unmatched_return('20000000-0000-4000-8000-000000000001', 'INV80-A', 'DOC80', 'سبب',
    '[{"variantId":"ccdd0000-0000-4000-8000-000000000402","quantity":1,"refundMinor":0}]'::jsonb)
  = (select id from public.returns where branch_id = '20000000-0000-4000-8000-000000000001' and document_no = 'DOC80'),
  'the same invoice and number answers with the same return');

select t.fails(
  $$select public.post_unmatched_return('20000000-0000-4000-8000-000000000001', 'INV80-B', 'DOC80', 'سبب',
      '[{"variantId":"ccdd0000-0000-4000-8000-000000000402","quantity":1,"refundMinor":0}]'::jsonb)$$,
  'RETURN_DOCUMENT_NO_EXISTS', 'a document number that belongs to another invoice is refused, not answered');

select t.ok(
  (select count(*) from public.returns where branch_id = '20000000-0000-4000-8000-000000000001' and document_no = 'DOC80') = 1,
  'and no second return was written under that number');
