-- Department standards (Biology, World Language) are now recognised in course documents: check every
-- document with a grading breakdown again on the next sync, so classes set up as "summative/formative"
-- move to their department's system without the student doing anything.
update public.class_docs set next_check_at = now() where grading is not null and not ignored;
