-- Style and citation guides gave their example dates as work. Read again in a few minutes, once the new reader is in place.
update class_docs set text_hash = null, next_check_at = now() + interval '6 minutes'
  where status in ('read', 'waiting') and not ignored
    and title ~* '\m(manual of style|style (guide|manual|sheet)|citation (guide|style|format|example)s?|how to cite|(mla|apa|chicago)[- ](style|format|citation|guide|reference)s?)\M';
