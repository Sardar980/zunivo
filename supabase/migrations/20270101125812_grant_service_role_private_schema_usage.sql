-- Migration: 20270101125812_grant_service_role_private_schema_usage.sql
-- Purpose: Allow service_role to invoke SECURITY INVOKER triggers on public.profiles
--          that reference private schema functions (resolves SQLSTATE 42501 on profile phone update)
--          without exposing schema private through PostgREST or granting any private table privileges.

GRANT USAGE ON SCHEMA private TO service_role;
