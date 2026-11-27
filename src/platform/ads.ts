// Rewarded-ad abstraction. Pure IAA: no in-app purchase code anywhere.
// web: grants reward immediately (test builds) | douyin: tt | wechat: wx | CrazyGames SDK v3 when present.
type Placement = 'revive' | 'double_gold';

declare const tt: any;
declare const wx: any;

const AD_UNITS: Record<string, Record<Placement, string>> = {
  tt: { revive: '', double_gold: '' }, // fill after 抖音小游戏 ad units are created
  wx: { revive: '', double_gold: '' },
};

function host(): 'tt' | 'wx' | 'crazy' | 'web' {
  if (typeof tt !== 'undefined' && tt?.createRewardedVideoAd) return 'tt';
  if (typeof wx !== 'undefined' && wx?.createRewardedVideoAd) return 'wx';
  if ((window as any).CrazyGames?.SDK?.ad) return 'crazy';
  return 'web';
}

export async function showRewarded(placement: Placement): Promise<boolean> {
  const h = host();
  if (h === 'web') return true;
  if (h === 'crazy') {
    return new Promise((resolve) => {
      (window as any).CrazyGames.SDK.ad.requestAd('rewarded', {
        adFinished: () => resolve(true),
        adError: () => resolve(false),
      });
    });
  }
  const api = h === 'tt' ? tt : wx;
  const unit = AD_UNITS[h][placement];
  if (!unit) {
    console.warn(`[ads] missing ${h} rewarded unit for ${placement}; fill AD_UNITS before release`);
    return false;
  }
  return new Promise((resolve) => {
    const ad = api.createRewardedVideoAd({ adUnitId: unit });
    const onClose = (res: { isEnded?: boolean }) => {
      ad.offClose(onClose);
      resolve(!!res?.isEnded);
    };
    ad.onClose(onClose);
    ad.onError?.(() => {
      api.showToast?.({ title: '广告暂不可用，请稍后再试', icon: 'none' });
      resolve(false);
    });
    ad.show().catch(() => ad.load().then(() => ad.show()).catch(() => resolve(false)));
  });
}

export function adHostLabel() {
  return host();
}
