-- ZUNIVO v3.1.0 Security Hardening: Revoke PUBLIC/anon EXECUTE on multi-device E2EE RPCs
-- Ensures only authenticated sessions can invoke device registration, pairing, revocation, and key lookup RPCs.

REVOKE ALL ON FUNCTION public.get_conversation_authorized_devices(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.register_current_device(text, text, text, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_device_link_session(uuid, text, text, text, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_device_link_session(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_device_link_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_linked_device(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_conversation_authorized_devices(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_current_device(text, text, text, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_device_link_session(uuid, text, text, text, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_device_link_session(uuid, uuid, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_device_link_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_linked_device(uuid) TO authenticated;
