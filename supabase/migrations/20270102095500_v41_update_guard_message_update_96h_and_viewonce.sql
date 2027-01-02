-- ZUNIVO v4.1.0 — Update private.guard_message_update() trigger to align with
-- the server-enforced 96-hour (4-day = 345600 seconds) Delete for Everyone window
-- and protect View Once immutability/one-time consumption invariants.

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  uid uuid := (select auth.uid());
begin
  -- Internal database cascades (e.g. ON DELETE SET NULL during GDPR user deletion) run without a user JWT
  if uid is null then
    return new;
  end if;

  if new.conversation_id <> old.conversation_id or new.sender_id <> old.sender_id then
    raise exception 'Immutable message metadata cannot be altered';
  end if;

  -- Prevent tampering with View Once flag or resetting an already-consumed View Once timestamp
  if new.is_view_once is distinct from old.is_view_once then
    raise exception 'Immutable View Once flag cannot be altered';
  end if;
  if old.view_once_opened_at is not null and new.view_once_opened_at is distinct from old.view_once_opened_at then
    raise exception 'View Once opened state cannot be reset or altered';
  end if;

  if uid <> old.sender_id then
    -- Allow atomic server-side View Once one-time consumption to scrub media_url when transitioning unopened -> opened
    if new.body is distinct from old.body
      or new.ciphertext is distinct from old.ciphertext
      or new.iv is distinct from old.iv
      or new.ephemeral_pub_jwk is distinct from old.ephemeral_pub_jwk
      or (
        new.media_url is distinct from old.media_url
        and not (old.is_view_once = true and old.view_once_opened_at is null and new.view_once_opened_at is not null and new.media_url is null)
      )
      or new.is_edited is distinct from old.is_edited
      or new.deleted_for_everyone_at is distinct from old.deleted_for_everyone_at then
      raise exception 'Only the original sender can edit or globally delete a message';
    end if;
    if not (old.deleted_for_users <@ new.deleted_for_users) then
      raise exception 'Cannot remove other users from deleted_for_users';
    end if;
  else
    if old.deleted_for_everyone_at is null and new.deleted_for_everyone_at is not null then
      if extract(epoch from (now() - old.created_at)) > 345600 then
        raise exception 'DELETE_WINDOW_EXCEEDED: Delete for everyone is only available within 96 hours (4 days) of sending.';
      end if;
    end if;
  end if;

  return new;
end;
$function$;
