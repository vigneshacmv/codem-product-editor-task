import { useState, useEffect } from "react";
import { authenticate } from "../shopify.server";
import { useLoaderData, useFetcher } from "react-router";
import { APP_HANDLE } from "../../app/config";
//Loader
export const loader = async ({ request, params }) => {
  const {admin,session}=await authenticate.admin(request);
  const authResult = admin;
  if(!authResult){
    throw new Response(
      "Unauthorized session"
    );
  }
    const url = new URL(request.url);
    const loadSiblings = url.searchParams.get( "siblings" );
    const storeHandle = session.shop.split(".")[0];
    const handle_value = params.handle;
    if (!handle_value) {
      throw new Response(
        "Handle is required to load product"
      );
    }
    const response = await admin.graphql(
      `#graphql
    query {
      products(
            first: 1,
            query: "handle:${handle_value}"
          ) {
            nodes{
          id
          title
          vendor
          productType
          status
          tags
          descriptionHtml
          variants(first: 1) {
            nodes {
              id
              sku
            }
          }
        }
      }
    }`,
      {
        variables: {
          handle: handle_value
        },
      }
    );
    const data = await response.json();
    const product = data.data.products.nodes[0];
    if (!product) {
      throw new Response(
        "Product not found"
      );
    }
    if (loadSiblings === "true") {
      try{
        const response = await admin.graphql(
          `query {
            products(
              first: 1,
              query: "handle:${handle_value}"
            ) {
              nodes{
              id
              metafield(
                namespace: "codem"
                key: "sibling_products"
              ) {
                value
                type
              }
            }
          }
        }`,
          {
            variables: {
              handle: handle_value,
            },
          }
        );
        const siblingData = await response.json();
        const siblingProduct = siblingData.data.products.nodes[0];
        let siblingHandles = [];
        if (siblingProduct.metafield?.value) {
          try {
            siblingHandles = JSON.parse(siblingProduct.metafield.value);
          } catch {
            siblingHandles = [];
          }
        }
        const siblings = [];
        for (const handle of siblingHandles) {
          const siblingResponse = await admin.graphql(
            `query GetSibling(
              $searchQuery: String!
            ) {
              products(
                first: 1,
                query: $searchQuery
              ) {
                nodes{
                id
                handle
                title
                featuredImage {
                  url
                }
                variants(first: 1) {
                  nodes {
                    sku
                  }
                }
              }
            }
          }`,
            {
              variables:{
                searchQuery:
              `handle:${handle}`,
              },
            }
          );
          const siblingResponseData = await siblingResponse.json();
          const sibling = siblingResponseData.data.products.nodes[0];
          if (sibling) {
            siblings.push({
              id: sibling.id,
              handle: sibling.handle,
              title: sibling.title,
              sku: sibling.variants.nodes[0]?.sku ?? "",
              image: sibling.featuredImage?.url ?? "",
            });
          }
        }
        return {siblings};
      }catch {
        return {error: true};
      }
    }
    return {
      product: {
        id: product.id,
        variantId:product.variants.nodes[0]?.id,
        title: product.title,
        sku: product.variants.nodes[0]?.sku ?? "",
        vendor: product.vendor,
        productType: product.productType,
        description: product.descriptionHtml,
        tags: product.tags,
        status: product.status,
        handle: handle_value
      },
      storeHandle
    };
};
//Action
export const action = async ({ request }) => {
  const {admin} = await authenticate.admin(request);
  const formData = await request.formData();
  const productId = formData.get("productId");
  const variantId = formData.get("variantId");
  const handle = formData.get("handle");
  if (!handle) {
    throw new Response(
      "Handle is required to update product",
    );
  }
  const tab = formData.get("tab");
  if (tab !== "basic-info" && tab !== "siblings") {
    throw new Response(
      "Unsupported tab"
    );
  }
  let changes;
  try {
    changes = JSON.parse(formData.get("changes"));
  } catch {
    throw new Response(
      "Invalid product payload"
    );
  }
 const siblingsRaw = formData.get("siblings");
 const siblings = siblingsRaw ? JSON.parse(siblingsRaw) : null;
    if (siblings !== null) {
      await admin.graphql(
        `mutation SetSiblingProducts(
          $metafields: [MetafieldsSetInput!]!
        ) {
          metafieldsSet(
            metafields: $metafields
          ) {
            metafields {
              id
              namespace
              key
              value
            }
            userErrors {
              field
              message
            }
          }
        }`,
        {
          variables: {
            metafields: [
              {
                ownerId: productId,
                namespace: "codem",
                key: "sibling_products",
                type: "json",
                value: JSON.stringify(siblings)
              },
            ],
          },
        }
      );
    }
  //validation Rules for Tab A
  if ("title" in changes) {
  const title = changes.title.trim();
    if (!title) {
      return {
        success:false,
        validationError:"Title is required"
      };
    }
    if (title.length < 3 || title.length > 200) {
      return {
        success:false,
        validationError:"Title must be between 3 and 200 characters"
      };
    }
  }
  if ("vendor" in changes) {
  const vendor = changes.vendor.trim();
    if (!vendor) {
      return {
        success:false,
        validationError:"Vendor is required"
      };
    }
  }
  if ("status" in changes) {
  const validStatuses = ["ACTIVE","DRAFT","ARCHIVED"];
    if (!validStatuses.includes(changes.status)) {
      return {
        success:false,
        validationError:"Invalid status"
      };
    }
  }
  if ("tags" in changes) {
    changes.tags =
      changes.tags
        .split(",")
        .map(tag => tag.trim().toLowerCase())
        .filter(Boolean);
    changes.tags = [...new Set(changes.tags)];
  }
  if (changes.sku && changes.sku.trim() !== "") {
    const skuCheckResponse = await admin.graphql(
    `#graphql
    query CheckSku(
      $query: String!
    ) {
      productVariants(
        first: 10,
        query: $query
      ) {
        nodes {
          id
          sku
          product {
            id
            title
          }
        }
      }
    }`,
    {
      variables: {
        query: `sku:${changes.sku}`,
      },
    }
   );
   const skuCheckData = await skuCheckResponse.json();
   const matchingVariants = skuCheckData.data.productVariants.nodes;
   const duplicateVariant = matchingVariants.find(variant => variant.id !== variantId);
   if (duplicateVariant) {
      return{
        success:false,
        validationError:`SKU "${changes.sku}" is already used by another product.`
      };
    }
  }
  //No-op Save
  if (Object.keys(changes).length === 0) {
    console.log("No changes detected");
    return {
      success: true,
      message: "No changes detected",
    };
  }
  //routing fields
  const productFields = {};
  const variantFields = {};
  for (const key in changes) {
    if (
      [
        "title",
        "vendor",
        "productType",
        "description",
        "tags",
        "status",
      ].includes(key)
    ) {
      productFields[key] = changes[key];
    }
    if (key === "sku") {
      variantFields[key] = changes[key];
    }
  }
  try{
    const productInput = {id: productId};
    if (productFields.title) {
      productInput.title = productFields.title;
    }
    if (productFields.vendor) {
      productInput.vendor = productFields.vendor;
    }
    if (productFields.productType) {
      productInput.productType = productFields.productType;
    }
    if (productFields.status) {
      productInput.status = productFields.status;
    }
    if (productFields.description) {
      productInput.descriptionHtml = productFields.description;
    }
  await admin.graphql(
    `mutation ProductUpdate(
      $product: ProductUpdateInput!
    ) {
      productUpdate(
        product: $product
      ) {
        product {
          id
          title
          status
        }
        userErrors {
          field
          message
        }
      }
    }`,
    {
      variables: {
        product: productInput,
      },
    }
  );
  if (Object.keys(variantFields).length > 0){
      await admin.graphql(
        `mutation ProductVariantsBulkUpdate(
          $productId: ID!,
          $variants: [ProductVariantsBulkInput!]!
        ) {
          productVariantsBulkUpdate(
            productId: $productId,
            variants: $variants
          ) {
            productVariants {
              id
              sku
            }
            userErrors {
              field
              message
            }
          }
        }`,
        {
          variables: {
            productId,
            variants: [
              {
                id: variantId,
                inventoryItem: {
                  sku: variantFields.sku
                },
              },
            ],
          },
        }
      );
    }
    return {success: true};
  }catch(error){
    console.error(error);
    throw new Response(
      "Unable to update product right now. Please try again."
    );
  }
};
//Helper Functions
function getChangedFields(original, current) {
  const changes = {};
  for (const key in current) {
    if (original[key] !== current[key]) {
      changes[key] = current[key];
    }
  }
  return changes;
}
function getProductEditUrl(storeHandle,handle) {
  return `https://admin.shopify.com/store/${storeHandle}/apps/${APP_HANDLE}/app/products/${handle}/edit`;
}
//component 
export default function ProductEdit() {
  const { product,storeHandle } = useLoaderData();
  const fetcher = useFetcher();
  const siblingsFetcher = useFetcher();
  const initialState = {
    basicInfo: {
      title: product.title,
      sku: product.sku,
      vendor: product.vendor,
      productType: product.productType,
      description: product.description,
      tags: product.tags.join(", "),
      status: product.status,
    },
    siblings: [],
  };
  const [originalState,setOriginalState] = useState(initialState);
  const [formState, setFormState] = useState(initialState);
  const [siblingsLoaded, setSiblingsLoaded] = useState(false);
  const [siblingsError,setSiblingsError] = useState(false);
  const [validationError,setValidationError] = useState("");
  const isDirty = JSON.stringify(formState) !== JSON.stringify(originalState);
  const [activeTab, setActiveTab] = useState("basic-info");
  useEffect(() => {
    if (siblingsFetcher.data?.error) {
      setSiblingsError(true);
      return;
    }
    if (Array.isArray(siblingsFetcher.data?.siblings)) {
      setSiblingsError(false);
      setFormState(prev => ({
        ...prev,
        siblings: siblingsFetcher.data.siblings,
      }));
      setOriginalState(prev => ({
        ...prev,
        siblings: structuredClone(siblingsFetcher.data.siblings),
      }));
    }
  }, [siblingsFetcher.data]);
  useEffect(() => {
    if (fetcher.data?.validationError) {
      setValidationError(fetcher.data.validationError);
    }
    if (fetcher.data?.success) {
      setOriginalState(structuredClone(formState));
      setValidationError("");
    } 
// eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.data]);
  //global Save Button function
  function handleSave() {
    const basicInfoChanges = getChangedFields(originalState.basicInfo,formState.basicInfo);
    const siblingsChanged = JSON.stringify(formState.siblings) !== JSON.stringify(originalState.siblings);
    const formData = new FormData();
    formData.append("tab","basic-info");
    formData.append("changes",JSON.stringify(basicInfoChanges));
    formData.append("productId",product.id);
    formData.append("variantId",product.variantId);
    formData.append("handle",product.handle);
    if(siblingsLoaded && siblingsChanged){
      formData.append("siblings",JSON.stringify(formState.siblings.map((s) => s.handle)));
    }
    fetcher.submit(formData, {method: "post"});
  }
  const styles = {
    buttons: {
      padding: "6px 12px",
      marginRight: "10px",
      cursor:"pointer"
    },
    basicInfoFields: {
      width: "100%",
      padding: "8px",
      border: "1px solid #ccc",
      borderRadius: "4px",
      marginTop: "4px",
    },
    basicInfoCards: {
      border: "1px solid #ddd",
      borderRadius: "8px",
      padding: "20px"
    },
    siblingCards: {
      display: "flex",
      alignItems: "center",
      gap: "12px",
      padding: "12px",
      border: "1px solid #ddd",
      borderRadius: "8px",
      marginBottom: "10px"
    },
    validationErrorCard: {
      background: "#fdeaea",
      color: "#d82c0d",
      padding: "10px",
      marginBottom: "15px",
      borderRadius: "4px",
      border: "1px solid #f5c2c7",
    }
  };
  return (
    <div>
      <div  style={{
        display: "flex",
        justifyContent: "center",
        gap: "10px",
        marginBottom: "20px",
        paddingBottom: "15px",
        borderBottom: "1px solid #ddd",
       }}>
        <h2 style={{margin: 0}}>
          Product Editor
        </h2>
        <br />
        <button
          style={styles.buttons}
          disabled={!isDirty}
          onClick={handleSave}>
          Save
        </button>
        <button
          style={styles.buttons}
          disabled={!isDirty}
          onClick={() => {
           setFormState(structuredClone(originalState));
           setValidationError("");
          }}>
          Discard
        </button>
      </div>
      <div>
        <button
          style={styles.buttons}
          onClick={() => setActiveTab("basic-info")}>
          Basic Info
        </button>
        <button
          style={styles.buttons}
          onClick={() => {
            setActiveTab("siblings");
            if (!siblingsLoaded) {
              siblingsFetcher.load(`/app/products/${product.handle}/edit?siblings=true`);
              setSiblingsLoaded(true);
            }
          }}>
          Siblings
        </button>
      </div>
      {activeTab === "basic-info" && (
        <>
          <h1>Basic Info</h1>
          {validationError && (
            <div style={styles.validationErrorCard}>
              {fetcher.data.validationError}
            </div>
          )}
          <div
            style={styles.basicInfoCards}>
            <label htmlFor="title">Title</label>
            <br />
            <input
              id="title"
              style={styles.basicInfoFields}
              type="text"
              value={formState.basicInfo.title}
              onChange={(e) =>
                  setFormState({
                    ...formState,
                    basicInfo: {
                      ...formState.basicInfo,
                      title: e.target.value,
                    },
                  })
              }
            />
          </div>
          <br />
          <div style={styles.basicInfoCards}>
            <label htmlFor="sku">SKU</label>
            <br />
            <input
              id="sku"
              style={styles.basicInfoFields}
              type="text"
              value={formState.basicInfo.sku}
              onChange={(e) =>
                setFormState({
                  ...formState,
                  basicInfo: {
                  ...formState.basicInfo,
                  sku: e.target.value,
                  },
                })
              }
            />
          </div>
          <br />
          <div style={styles.basicInfoCards}>
            <label htmlFor="vendor">Vendor</label>
            <br />
            <input
              id="vendor"
              style={styles.basicInfoFields}
              type="text"
              value={formState.basicInfo.vendor}
              onChange={(e) =>
                setFormState({
                  ...formState,
                  basicInfo:{
                  ...formState.basicInfo,
                  vendor: e.target.value,
                  },
                })
              }
            />
          </div>
          <br />
          <div style={styles.basicInfoCards}>
            <label htmlFor="product type">Product Type</label>
            <br />
            <input
              id="product type"
              style={styles.basicInfoFields}
              type="text"
              value={formState.basicInfo.productType}
              onChange={(e) =>
                setFormState({
                  ...formState,
                  basicInfo: {
                  ...formState.basicInfo,
                  productType: e.target.value,
                  },
                })
              }
            />
          </div>
          <br />
          <div style={styles.basicInfoCards}>
            <label htmlFor="description">Description</label>
            <br />
            <textarea
              id="description"
              style={{
                ...styles.basicInfoFields,
                minHeight: "120px",
                resize: "vertical",
              }}
              rows="5"
              value={formState.basicInfo.description}
              onChange={(e) =>
                setFormState({
                  ...formState,
                  basicInfo: {
                  ...formState.basicInfo,
                  description: e.target.value,
                  },
                })
              }
            />
          </div>
          <br />
          <div style={styles.basicInfoCards}>
            <label htmlFor="tags">Tags</label>
            <br />
            <input
              id="tags"
              style={styles.basicInfoFields}
              type="text"
              value={formState.basicInfo.tags}
              onChange={(e) =>
                setFormState({
                  ...formState,
                  basicInfo: {
                  ...formState.basicInfo,
                  tags: e.target.value,
                  },
                })
              }
            />
          </div>
          <br />
          <div style={styles.basicInfoCards}>
            <label htmlFor="status">Status</label>
            <br />
            <select
              id="status"
              style={styles.basicInfoFields}
              value={formState.basicInfo.status}
              onChange={(e) =>
                setFormState({
                  ...formState,
                  basicInfo: {
                  ...formState.basicInfo,
                  status: e.target.value,
                  },
                })
              }
            >
              <option value="ACTIVE">Active</option>
              <option value="DRAFT">Draft</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>
          <br />
        </>
      )}
      {activeTab === "siblings" && (
        <div>
          {siblingsError && (
            <p>Unable to load sibling tab data right now. Please try again.</p>
          )}
          <h1>Siblings</h1>
          {siblingsFetcher.state === "loading" && (
            <p>Loading siblings...</p>
          )}
          {siblingsFetcher.state === "idle" &&
          !siblingsError &&
          formState.siblings.length === 0 && (
          <p>No sibling products configured.</p>
          )}
          <ul>
            {formState.siblings.map(
              (sibling) => (
                <li
                  key={sibling.id}
                  style={styles.siblingCards}
                  >
                  <div
                    style={{
                      width: "60px",
                      height: "60px",
                      flexShrink: 0,
                    }}
                    >
                    {sibling.image ? (
                      <img
                        src={sibling.image}
                        alt={sibling.title}
                        width="60"
                        style={{objectFit: "cover",borderRadius: "6px"}}
                        />
                      ) : (
                      <div
                        style={{
                          width: "50px",
                          height: "50px",
                          borderRadius: "50%",
                          background: "#ddd",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontWeight: "bold",
                        }}
                        >
                        {sibling.title?.charAt(0).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <strong>{sibling.title}</strong>
                    <div>SKU: {sibling.sku || "-"}</div>
                  </div>
                  <button
                    style={styles.buttons}
                    onClick={() => {window.open(getProductEditUrl(storeHandle,sibling.handle), "_blank");}}>
                    Open
                  </button>
                  <button
                    style={styles.buttons}
                    onClick={() =>
                      setFormState({
                        ...formState,
                        siblings: formState.siblings.filter((s) =>s.handle !== sibling.handle),
                      })
                    }>
                    Remove
                  </button>
                </li>
              )
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
