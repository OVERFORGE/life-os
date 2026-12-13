module.exports = function (api) {
  const isTest = api.env('test');
  api.cache(() => String(isTest));
  return {
    presets: [
      [
        require('babel-preset-expo'),
        isTest ? {} : { jsxImportSource: 'nativewind' },
      ],
      ...(!isTest ? [require('nativewind/babel')] : []),
    ],
    plugins: [
      require('react-native-reanimated/plugin'),
    ],
  };
};
