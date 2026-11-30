/**
 * Apple Maps style Device Heading & Orientation Tracker
 * Captures iOS CoreLocation webkitCompassHeading and W3C 3D tilt-compensated
 * orientation matrix with smooth 60fps circular interpolation, 359°-0° boundary
 * wrapping, and iOS 13+ per-session user-gesture permission activation.
 */

import { saveUserPermissionsToDatabase } from '../services/firestoreSync';
import { motionPermissionService } from '../services/motionPermissionService';

export interface DeviceHeadingListener {
  (heading: number, mapCompensatedHeading: number): void;
}

class DeviceHeadingManager {
  private currentHeading: number = 0;
  private targetHeading: number = 0;
  private mapBearing: number = 0;
  private isListening: boolean = false;
  private hasReceivedSensorData: boolean = false;
  private sessionPermissionGranted: boolean = false;
  private hasPersistedDbGrant: boolean = false;
  private animFrameId: number | null = null;
  private listeners: Set<DeviceHeadingListener> = new Set();
  private lastAbsoluteTimestamp: number = 0;
  private lastWebkitCompass: number = -1;
  private lastWebkitCompassMoveTime: number = 0;
  private imuCompassOffset: number = 0;
  private hasImuOffset: boolean = false;
  private lastAnimTime: number = 0;

  constructor() {
    this.handleOrientation = this.handleOrientation.bind(this);
    this.handleAbsoluteOrientation = this.handleAbsoluteOrientation.bind(this);
    this.animationLoop = this.animationLoop.bind(this);
    this.requestPermission = this.requestPermission.bind(this);
    this.silentWakeup = this.silentWakeup.bind(this);

    if (!this.isPermissionRequired()) {
      this.sessionPermissionGranted = true;
    }

    if (typeof window !== 'undefined') {
      motionPermissionService.onGrantRecovered(() => {
        this.sessionPermissionGranted = true;
        if (this.listeners.size > 0 || this.isListening) {
          this.isListening = true;
          this.reattachListeners();
        }
      });

      motionPermissionService.onRevoked(() => {
        this.sessionPermissionGranted = false;
        this.isListening = false;
        this.detachListeners();
        if (this.animFrameId) {
          cancelAnimationFrame(this.animFrameId);
          this.animFrameId = null;
        }
      });
    }
  }

  public getCurrentHeading(): number {
    return this.currentHeading;
  }

  public getTargetHeading(): number {
    return this.targetHeading;
  }

  public hasSensorData(): boolean {
    return this.hasReceivedSensorData;
  }

  public setMapBearing(bearing: number) {
    this.mapBearing = typeof bearing === 'number' && !isNaN(bearing) ? bearing : 0;
  }

  public isPermissionRequired(): boolean {
    return motionPermissionService.getSnapshot().requiresExplicitGestureApi;
  }

  /**
   * Returns true if motion/compass permission is already resolved (granted or denied)
   * or does not require an explicit iOS gesture prompt.
   */
  public isPermissionHandled(): boolean {
    if (typeof window === 'undefined') return true;
    const snap = motionPermissionService.getSnapshot();
    if (!snap.requiresExplicitGestureApi) return true;
    return (
      this.hasReceivedSensorData ||
      this.sessionPermissionGranted ||
      snap.status === 'granted' ||
      snap.status === 'denied' ||
      snap.hasPromptedInSession
    );
  }

  public markPermissionHandled() {
    this.sessionPermissionGranted = true;
    motionPermissionService.recordVerifiedGrant();
    if (typeof window !== 'undefined' && !this.hasPersistedDbGrant) {
      this.hasPersistedDbGrant = true;
      saveUserPermissionsToDatabase({ motionGranted: true }).catch(() => {});
    }
  }

  /**
   * Passive subscription for map/UI consumers — NEVER triggers permission prompts on mount.
   */
  public subscribe(listener: DeviceHeadingListener): () => void {
    this.listeners.add(listener);
    listener(this.currentHeading, this.getCompensatedHeading());

    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stop();
      }
    };
  }

  /**
   * Starts orientation listeners ONLY if permission is already granted / implicit.
   * Never prompts or attaches global click listeners.
   */
  public startIfPermittedSilently(): void {
    if (typeof window === 'undefined') return;
    const action = motionPermissionService.evaluateRequestSync({
      isMotionNeededNow: true,
      isExplicitUserAction: false,
      isPassiveInit: true,
    });
    if (action !== 'start_silent') return;

    this.sessionPermissionGranted = true;
    if (!this.isListening) {
      this.isListening = true;
      this.attachListeners();
    }
  }

  /**
   * Centralized entry point whenever a screen or user gesture needs motion/compass sensors.
   * - Granted/implicit: activates silently (Rule 3 & 10)
   * - Prompt + user gesture: prompts ONCE (Rule 2 & 6)
   * - Denied: never spams; optionally shows friendly guidance (Rule 5)
   */
  public ensureMotionWhenNeeded(options?: {
    isExplicitUserAction?: boolean;
    suppressGuidance?: boolean;
  }): Promise<boolean> {
    if (typeof window === 'undefined') return Promise.resolve(false);

    const isExplicit = Boolean(options?.isExplicitUserAction);
    const suppressGuidance = Boolean(options?.suppressGuidance);

    const snap = motionPermissionService.getSnapshot();
    if (this.hasReceivedSensorData && this.sessionPermissionGranted && snap.status !== 'denied') {
      if (!this.isListening) {
        this.isListening = true;
        this.attachListeners();
      }
      return Promise.resolve(true);
    }

    if (isExplicit) {
      return motionPermissionService
        .requestPermissionFromGesture({
          isExplicitUserAction: true,
          suppressGuidance,
        })
        .then((granted) => {
          if (granted) {
            this.sessionPermissionGranted = true;
            this.isListening = true;
            this.reattachListeners();
            if (!this.hasPersistedDbGrant) {
              this.hasPersistedDbGrant = true;
              saveUserPermissionsToDatabase({ motionGranted: true }).catch(() => {});
            }
          } else {
            const updatedSnap = motionPermissionService.getSnapshot();
            if (updatedSnap.status === 'denied' || updatedSnap.status === 'unsupported') {
              this.sessionPermissionGranted = false;
              this.isListening = false;
              this.detachListeners();
            }
          }
          return granted;
        });
    }

    const action = motionPermissionService.evaluateRequestSync({
      isMotionNeededNow: true,
      isExplicitUserAction: false,
      suppressGuidance,
    });

    if (action === 'start_silent') {
      this.sessionPermissionGranted = true;
      this.isListening = true;
      this.reattachListeners();
      return Promise.resolve(true);
    }

    if (action === 'show_denied_guidance' || action === 'unsupported') {
      this.sessionPermissionGranted = false;
      this.isListening = false;
      this.detachListeners();
    }

    return Promise.resolve(false);
  }

  public start() {
    this.startIfPermittedSilently();
  }

  private attachListeners() {
    if (typeof window === 'undefined') return;

    try {
      if ('ondeviceorientationabsolute' in window) {
        window.addEventListener('deviceorientationabsolute', this.handleAbsoluteOrientation as any, true);
      }
      window.addEventListener('deviceorientation', this.handleOrientation as any, true);
    } catch {
      // Ignored
    }
  }

  private detachListeners() {
    if (typeof window === 'undefined') return;

    try {
      if ('ondeviceorientationabsolute' in window) {
        window.removeEventListener('deviceorientationabsolute', this.handleAbsoluteOrientation as any, true);
      }
      window.removeEventListener('deviceorientation', this.handleOrientation as any, true);
    } catch {
      // Ignored
    }
  }

  /**
   * Removes and re-registers orientation listeners.
   * Required on iOS WebKit when listeners were initially added prior to requestPermission() resolving 'granted'.
   */
  private reattachListeners() {
    this.detachListeners();
    this.attachListeners();
  }

  public async silentWakeup(): Promise<void> {
    this.startIfPermittedSilently();
  }

  public requestPermission(options?: { suppressGuidance?: boolean }): Promise<boolean> {
    return this.ensureMotionWhenNeeded({
      isExplicitUserAction: true,
      suppressGuidance: options?.suppressGuidance,
    });
  }

  public stop() {
    if (typeof window === 'undefined') return;
    this.isListening = false;
    this.detachListeners();

    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  private getScreenOrientationAngle(): number {
    if (typeof window === 'undefined') return 0;
    if (
      window.screen &&
      window.screen.orientation &&
      typeof window.screen.orientation.angle === 'number'
    ) {
      return window.screen.orientation.angle || 0;
    }
    if (typeof (window as any).orientation === 'number') {
      return (window as any).orientation || 0;
    }
    return 0;
  }

  private handleAbsoluteOrientation(event: DeviceOrientationEvent) {
    this.processOrientationEvent(event, true);
  }

  private handleOrientation(event: DeviceOrientationEvent) {
    this.processOrientationEvent(event, false);
  }

  /**
   * Computes true 3D tilt-compensated compass heading [0, 360) from W3C Euler angles (alpha, beta, gamma).
   * Projects the device's horizontal right-edge axis (+X_device, 1st column of R = Rz(alpha)*Rx(beta)*Ry(gamma))
   * onto the Earth (East, North) plane.
   *
   * Unlike raw (360 - alpha) which suffers from severe Euler gimbal lock when the phone is held
   * upright in the user's hand (beta = 45°..90°), and unlike the camera-normal vector (-Z_device)
   * which vanishes when the phone is held flat (beta = 0°), +X_device remains horizontal across
   * all portrait tilt angles from 0° (flat) to 90°+ (vertical) with zero gimbal lock or 180° flips.
   */
  private computeTiltCompensatedHeading(
    alpha: number,
    beta: number | null,
    gamma: number | null
  ): number {
    const b = typeof beta === 'number' && !isNaN(beta) ? beta : 0;
    const g = typeof gamma === 'number' && !isNaN(gamma) ? gamma : 0;

    const radA = (alpha * Math.PI) / 180;
    const radB = (b * Math.PI) / 180;
    const radG = (g * Math.PI) / 180;

    const cA = Math.cos(radA);
    const sA = Math.sin(radA);
    const sB = Math.sin(radB);
    const cG = Math.cos(radG);
    const sG = Math.sin(radG);

    // 1st column of W3C rotation matrix R: Earth (East, North) coordinates of +X_device (right side of phone)
    const eastX = cA * cG - sA * sB * sG;
    const northX = sA * cG + cA * sB * sG;

    // Forward direction is 90° counter-clockwise from +X_device:
    // forwardEast = -northX, forwardNorth = eastX
    const forwardEast = -northX;
    const forwardNorth = eastX;

    const heading = Math.atan2(forwardEast, forwardNorth) * (180 / Math.PI);
    return ((heading % 360) + 360) % 360;
  }

  private processOrientationEvent(event: DeviceOrientationEvent, isAbsoluteEvent: boolean) {
    if (!event) return;

    const now = performance.now();
    const screenAngle = this.getScreenOrientationAngle();
    let heading: number | null = null;

    const rawWebkitCompass = (event as any).webkitCompassHeading;
    const webkitAccuracy = (event as any).webkitCompassAccuracy;
    const hasValidWebkitCompass =
      typeof rawWebkitCompass === 'number' && !isNaN(rawWebkitCompass) && rawWebkitCompass >= 0;
    const hasValidAlpha = typeof event.alpha === 'number' && !isNaN(event.alpha);

    // 1. iOS Safari / WebKit: Use Apple's hardware-fused 3D tilt-compensated webkitCompassHeading
    if (hasValidWebkitCompass) {
      const compassHeading = (rawWebkitCompass + screenAngle + 360) % 360;
      const compassChanged =
        this.lastWebkitCompass < 0 || Math.abs(rawWebkitCompass - this.lastWebkitCompass) > 0.01;

      if (compassChanged) {
        this.lastWebkitCompass = rawWebkitCompass;
        this.lastWebkitCompassMoveTime = now;
      }

      const isCompassCalibrated =
        rawWebkitCompass > 0 || (typeof webkitAccuracy === 'number' && webkitAccuracy >= 0);

      if (hasValidAlpha) {
        const imuHeading =
          (this.computeTiltCompensatedHeading(event.alpha as number, event.beta, event.gamma) +
            screenAngle +
            360) %
          360;

        if (isCompassCalibrated && (compassChanged || now - this.lastWebkitCompassMoveTime < 350)) {
          // Anchor 3D IMU offset to Apple's true magnetic compass heading
          this.imuCompassOffset = (compassHeading - imuHeading + 360) % 360;
          this.hasImuOffset = true;
          heading = compassHeading;
        } else {
          // Indoor fallback when magnetometer is uncalibrated or momentarily static:
          // use 3D tilt-compensated IMU heading anchored to the last valid compass offset
          heading = this.hasImuOffset
            ? (imuHeading + this.imuCompassOffset + 360) % 360
            : imuHeading;
        }
      } else {
        heading = compassHeading;
      }
    }
    // 2. Android / Standard W3C DeviceOrientation (deviceorientationabsolute preferred)
    else if (hasValidAlpha) {
      if (isAbsoluteEvent || event.absolute === true) {
        this.lastAbsoluteTimestamp = now;
        const rawTiltHeading = this.computeTiltCompensatedHeading(
          event.alpha as number,
          event.beta,
          event.gamma
        );
        heading = (rawTiltHeading + screenAngle + 360) % 360;
      } else if (now - this.lastAbsoluteTimestamp > 1000) {
        const rawTiltHeading = this.computeTiltCompensatedHeading(
          event.alpha as number,
          event.beta,
          event.gamma
        );
        heading = (rawTiltHeading + screenAngle + 360) % 360;
      }
    }

    if (heading !== null && !isNaN(heading)) {
      this.applyNewHeading(heading);
    }
  }

  private applyNewHeading(heading: number) {
    const normalizedHeading = ((heading % 360) + 360) % 360;

    if (!this.hasReceivedSensorData) {
      this.hasReceivedSensorData = true;
      this.sessionPermissionGranted = true;
      this.currentHeading = normalizedHeading;
      this.targetHeading = normalizedHeading;
      this.markPermissionHandled();
      this.emitToListeners();
      return;
    }

    let diff = normalizedHeading - this.targetHeading;
    while (diff < -180) diff += 360;
    while (diff > 180) diff -= 360;
    if (Math.abs(diff) < 0.12) return;

    this.targetHeading = normalizedHeading;

    if (this.isListening && !this.animFrameId) {
      this.lastAnimTime = 0;
      this.animFrameId = requestAnimationFrame(this.animationLoop);
    }
  }

  private emitToListeners() {
    const compensated = this.getCompensatedHeading();
    this.listeners.forEach((listener) => {
      listener(this.currentHeading, compensated);
    });
  }

  private animationLoop(timestamp?: number) {
    if (!this.isListening || !this.hasReceivedSensorData) {
      this.animFrameId = null;
      return;
    }

    const now = typeof timestamp === 'number' ? timestamp : performance.now();
    const dt = this.lastAnimTime ? Math.min((now - this.lastAnimTime) / 1000, 0.08) : 0.016;
    this.lastAnimTime = now;

    // Shortest angular difference between current and target heading [-180, 180]
    let diff = this.targetHeading - this.currentHeading;
    while (diff < -180) diff += 360;
    while (diff > 180) diff -= 360;

    const absDiff = Math.abs(diff);

    if (absDiff > 0.15) {
      // High-responsiveness Apple Maps style exponential smoothing
      const lambda = absDiff > 12 ? 28 : absDiff > 2 ? 22 : 16;
      const factor = Math.min(1, 1 - Math.exp(-lambda * dt));
      this.currentHeading = (this.currentHeading + diff * factor + 360) % 360;
      this.emitToListeners();
      this.animFrameId = requestAnimationFrame(this.animationLoop);
    } else {
      if (this.currentHeading !== this.targetHeading) {
        this.currentHeading = this.targetHeading;
        this.emitToListeners();
      }
      this.animFrameId = null;
    }
  }

  private getCompensatedHeading(): number {
    return (this.currentHeading - this.mapBearing + 360) % 360;
  }
}

export const deviceHeadingManager = new DeviceHeadingManager();
