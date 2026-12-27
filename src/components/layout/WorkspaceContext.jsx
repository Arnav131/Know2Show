"use client";

import React, { createContext, useContext, useState } from "react";

const WorkspaceContext = createContext({
  searchQuery: "",
  setSearchQuery: () => {},
  mobileSidebarOpen: false,
  setMobileSidebarOpen: () => {},
  targetRoleSummary: null,
  setTargetRoleSummary: () => {},
});

export function WorkspaceProvider({ children }) {
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [targetRoleSummary, setTargetRoleSummary] = useState(null);

  return (
    <WorkspaceContext.Provider
      value={{
        searchQuery,
        setSearchQuery,
        mobileSidebarOpen,
        setMobileSidebarOpen,
        targetRoleSummary,
        setTargetRoleSummary,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  return useContext(WorkspaceContext);
}
