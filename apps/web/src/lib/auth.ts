import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/react";
import { useNavigate } from "react-router";
import { api, type Me } from "./api";

export const authClient = createAuthClient();
export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api<Me | null>("/me"), refetchInterval: 10_000 });

export function useSignOut() {
  const client = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await authClient.signOut();
    client.clear();
    navigate("/sign-in");
  };
}
