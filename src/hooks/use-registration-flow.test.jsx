import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { TxBuilder } from "@nockchain/rose-wasm";
import { useRegistrationFlow } from "./use-registration-flow";

const mockPostRegister = vi.fn();
vi.mock("@/api", () => ({
  postRegister: (...args) => mockPostRegister(...args),
}));

function buildWasmMock() {
  class TxBuilder {
    constructor() {}
    simpleSpend(...args) {
      TxBuilder.lastCall = args;
    }
    build() {
      return {
        id: { value: "tx123" },
        toRawTx: () => ({
          toProtobuf: () => "raw-tx",
        }),
      };
    }
    allNotes() {
      return { notes: ["note1"], spendConditions: ["sc1"] };
    }
  }

  class Digest {
    constructor(value) {
      this.value = value;
    }
  }

  return {
    Pkh: {
      single: (addr) => ({ value: addr }),
    },
    SpendCondition: {
      newPkh: (pkh) => ({
        value: `sc-${pkh.value}`,
        firstName: () => ({ value: pkh.value }),
      }),
    },
    Note: {
      fromProtobuf: (note) => ({
        value: note,
        // 10,000 NOCK in nicks (1 NOCK = 2^16 nicks). Must exceed the domain
        // gift (5,000 NOCK for a 4-char name like "good.nock") plus the
        // ~100 NOCK fee buffer enforced by `useRegistrationFlow`.
        assets: BigInt(10_000) * BigInt(65536),
      }),
    },
    TxBuilder,
    Digest,
  };
}

// The hook imports these directly; mock them so tests don't try to load real WASM.
vi.mock("@nockchain/rose-wasm", () => buildWasmMock());

describe("useRegistrationFlow", () => {
  const provider = {
    signRawTx: vi.fn(async () => "signed"),
  };
  const rpcClient = {
    getBalanceByFirstName: vi.fn(async () => ({
      notes: [{ note: "note" }],
    })),
    sendTransaction: vi.fn(async () => ({ ok: true })),
  };

  beforeEach(() => {
    mockPostRegister.mockReset();
    provider.signRawTx.mockClear();
    rpcClient.getBalanceByFirstName.mockClear();
    rpcClient.sendTransaction.mockClear();
  });

  it("fails validation when name is invalid", async () => {
    const { result } = renderHook(() =>
      useRegistrationFlow({ provider, rpcClient })
    );

    await act(async () => {
      await result.current.registerDomain("BadName", "addr");
    });

    expect(result.current.status).toBe("failed");
    expect(result.current.statusText).toContain("alphanumeric lowercase");
  });

  it("fails when address is missing", async () => {
    const { result } = renderHook(() =>
      useRegistrationFlow({ provider, rpcClient })
    );

    await act(async () => {
      await result.current.registerDomain("good.nock", null);
    });

    expect(result.current.status).toBe("failed");
    expect(result.current.statusText).toContain("connect your wallet");
  });

  it("pays the treasury without attaching a memo", async () => {
    TxBuilder.lastCall = undefined;
    mockPostRegister.mockResolvedValue({
      status: "pending",
      name: "good.nock",
      address: "addr123",
    });

    const { result } = renderHook(() =>
      useRegistrationFlow({ provider, rpcClient })
    );

    await act(async () => {
      await result.current.registerDomain("good.nock", "addr123");
    });

    expect(TxBuilder.lastCall).toHaveLength(8);
    expect(TxBuilder.lastCall[4]).toBeUndefined();
    expect(TxBuilder.lastCall[6]).toBe(false);
    expect(TxBuilder.lastCall[7]).toBeUndefined();
    expect(TxBuilder.lastCall).not.toContain("good.nock");
  });

  it("sets pending status after successful send", async () => {
    mockPostRegister.mockResolvedValue({
      status: "pending",
      name: "good.nock",
      address: "addr123",
    });

    const { result } = renderHook(() =>
      useRegistrationFlow({ provider, rpcClient })
    );

    await act(async () => {
      await result.current.registerDomain("good.nock", "addr123");
    });

    expect(mockPostRegister).toHaveBeenCalledWith("good.nock", "addr123");
    expect(result.current.status).toBe("pending");
    expect(result.current.transactionHash).toBe("tx123");
  });
});

