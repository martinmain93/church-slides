export default {
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    return Response.redirect(`https://churchslides.app${pathname}${search}`, 301);
  },
};
