-- Migration: 20270101131546_grant_service_role_private_is_admin.sql
-- Purpose: Allow service_role to execute private.is_admin() inside the SECURITY INVOKER
--          trigger private.guard_profile_privileged_fields() during public.profiles updates
--          (resolves SQLSTATE 42501 on phone verification profile update) without exposing
--          schema private to PostgREST or granting any private table privileges.

GRANT EXECUTE ON FUNCTION private.is_admin() TO service_role;
