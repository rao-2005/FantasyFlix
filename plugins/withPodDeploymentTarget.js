const { withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Raise every CocoaPods target to the app's minimum iOS version.
 *
 * Several pods still ship resource bundles declaring iOS 9-13 (SDWebImage, RNSVG's filters,
 * AsyncStorage's resources). Xcode 26 and later refuse to build anything below iOS 15, so a
 * clean prebuild stopped with "the range of supported deployment target versions is 15.0 to
 * 27.2.x". React Native's own post_install fixes the pod targets but not their resource bundles,
 * so this walks every target in the Pods project.
 */
const MIN = '15.1';

module.exports = function withPodDeploymentTarget(config) {
  return withDangerousMod(config, [
    'ios',
    (cfg) => {
      const podfile = path.join(cfg.modRequest.platformProjectRoot, 'Podfile');
      let contents = fs.readFileSync(podfile, 'utf8');
      if (contents.includes('# raise-pod-deployment-target')) return cfg;

      const anchor = '    )\n  end\nend';
      const patch = `    )

    # raise-pod-deployment-target
    installer.pods_project.targets.each do |pod_target|
      pod_target.build_configurations.each do |build_configuration|
        current = build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        if current.nil? || current.to_f < ${MIN}
          build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${MIN}'
        end
      end
    end
  end
end`;

      if (!contents.includes(anchor)) {
        throw new Error('withPodDeploymentTarget: could not find the post_install block in the Podfile');
      }
      contents = contents.replace(anchor, patch);
      fs.writeFileSync(podfile, contents);
      return cfg;
    },
  ]);
};
