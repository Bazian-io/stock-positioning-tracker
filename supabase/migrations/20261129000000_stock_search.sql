-- Bound search transfer before it leaves the database. No stored financial data changes.
begin;

create function public.search_stocks(p_search text, p_offset integer, p_limit integer, p_on_date date)
returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog, public
as $$
declare
  search_text text;
  upper_text text;
  ticker_text text;
begin
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100
    or p_on_date is null or p_search is null then
    raise exception 'Search requires text, date, nonnegative offset and page size between 1 and 100'
      using errcode = '22023';
  end if;
  -- The trim set and Unicode uppercase match JavaScript trim()/toUpperCase().
  search_text := btrim(translate(p_search, E'%_*\\', ''),
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
  upper_text := upper(search_text collate "und-x-icu");
  ticker_text := translate(upper_text, './', '--');

  return (
    with candidates as (
      select s.id, s.issuer_name, s.listing_name, s.share_class, s.security_type,
        t.id as identifier_id, t.identifier_value as ticker, t.namespace,
        case
          when exists (select 1 from public.security_identifiers c where c.security_id = s.id
            and c.identifier_type = 'cusip' and c.identifier_value = upper_text) then 4
          when s.listing_name ilike '%' || search_text || '%' then 3
          when s.issuer_name ilike '%' || search_text || '%' then 2
          when t.identifier_value ilike '%' || ticker_text || '%' then 1
          else 0
        end as match_priority
      from public.security_identifiers t
      join public.securities s on s.id = t.security_id
      where t.identifier_type = 'ticker' and t.valid_from <= p_on_date
        and (t.valid_to is null or t.valid_to > p_on_date)
    ), matches as materialized (
      -- The previous merge gives CUSIP/name matches precedence over ticker-only matches.
      -- An identifier tie is resolved by ID, rather than relying on unspecified query order.
      select distinct on (id) * from candidates where match_priority > 0
      order by id, match_priority desc, identifier_id desc
    ), page as (
      select * from matches
      -- ICU root ordering matches the app's localeCompare for US tickers, including punctuation.
      -- Do not use the database's default/C collation: e.g. A$A and A-A sort differently.
      order by (ticker = ticker_text) desc, ticker collate "und-x-icu", namespace collate "und-x-icu", id
      offset p_offset limit p_limit
    )
    select jsonb_build_object(
      'total', (select count(*)::text from matches),
      'rows', coalesce((select jsonb_agg(jsonb_build_array(
        id, ticker, namespace, issuer_name, listing_name, share_class, security_type
      ) order by (ticker = ticker_text) desc, ticker collate "und-x-icu", namespace collate "und-x-icu", id)
      from page), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.search_stocks(text, integer, integer, date) from public, anon, authenticated, service_role;
grant execute on function public.search_stocks(text, integer, integer, date) to anon, authenticated, service_role;
comment on function public.search_stocks(text, integer, integer, date) is
  'Read-only stock search: exact total and at most 100 [security ID, ticker, exchange, issuer, listing name, share class, type] rows. Caller RLS applies.';

notify pgrst, 'reload schema';
commit;
