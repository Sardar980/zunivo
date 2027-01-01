-- Migration 018: Explicitly revoke anon EXECUTE on authenticated-only identity/friend/privacy RPCs
revoke execute on function public.claim_username(text, text, text) from anon;
revoke execute on function public.search_users_directory(text, integer) from anon;
revoke execute on function public.send_friend_request(uuid) from anon;
revoke execute on function public.accept_friend_request(uuid) from anon;
revoke execute on function public.reject_friend_request(uuid) from anon;
revoke execute on function public.cancel_friend_request(uuid, text) from anon;
revoke execute on function public.unfriend_user(uuid) from anon;
revoke execute on function public.block_user(uuid, text) from anon;
revoke execute on function public.unblock_user(uuid) from anon;
revoke execute on function public.get_friends_hub_data() from anon;
revoke execute on function public.start_direct_conversation(uuid) from anon;
revoke execute on function public.start_direct_call(uuid, text) from anon;
revoke execute on function public.join_call_by_room_code(text) from anon;
