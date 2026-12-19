import '@testing-library/jest-dom/vitest';
import {afterEach,vi} from 'vitest';
import {cleanup} from '@testing-library/react';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
Object.defineProperty(window,'matchMedia',{writable:true,value:vi.fn(query=>({matches:false,media:query,addEventListener:vi.fn(),removeEventListener:vi.fn()}))});
Object.defineProperty(window,'scrollTo',{writable:true,value:vi.fn()});
HTMLElement.prototype.setPointerCapture=vi.fn();
HTMLElement.prototype.releasePointerCapture=vi.fn();
window.PointerEvent=MouseEvent;
class ResizeObserver{observe(){}unobserve(){}disconnect(){}}
vi.stubGlobal('ResizeObserver',ResizeObserver);
