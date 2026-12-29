import { test, expect } from "bun:test";
import { Semaphore } from "../src/services/semaphore";

test("Semaphore limits concurrent executions to max", async () => {
  const max = 3;
  const semaphore = new Semaphore(max);

  let currentActive = 0;
  let maxObservedActive = 0;

  const task = async () => {
    await semaphore.acquire();
    currentActive++;
    if (currentActive > maxObservedActive) {
      maxObservedActive = currentActive;
    }

    await Bun.sleep(20);

    currentActive--;
    semaphore.release();
  };

  await Promise.all(Array.from({ length: 10 }, () => task()));

  expect(maxObservedActive).toBe(max);
  expect(semaphore.getActiveCount()).toBe(0);
  expect(semaphore.getQueueLength()).toBe(0);
});

test("Semaphore releases slot on error", async () => {
  const semaphore = new Semaphore(1);

  await semaphore.acquire();
  try {
    throw new Error("Failure");
  } catch {
  } finally {
    semaphore.release();
  }

  expect(semaphore.getActiveCount()).toBe(0);

  let ran = false;
  await semaphore.acquire();
  ran = true;
  semaphore.release();

  expect(ran).toBe(true);
});
