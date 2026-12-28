let publicPath = '/tractoscope';

if (process.env.NODE_ENV !== 'production') {
    publicPath = '/';
} else if (process.env.DEPLOY_ENV === 'netlify') {
    publicPath = '/';
}

module.exports = {
  publicPath: publicPath,
  // webpack 5.89 inner-graph analysis drops a function NiiVue needs: the built page is blank
  configureWebpack: { optimization: { innerGraph: false } }
}