-- Account deletion also clears the reminder "already sent today" markers (they have no foreign key).
CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'backups'
AS $function$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into public.audit_log(user_id, action) values (auth.uid(), 'account_deleted');
  delete from public.push_sent where user_id = auth.uid();
  delete from backups.tracking_data_snap where user_id = auth.uid();
  delete from backups.profiles_snap where id = auth.uid();
  delete from auth.users where id = auth.uid();
end $function$;
